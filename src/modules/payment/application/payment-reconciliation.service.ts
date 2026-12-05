import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { AuditLogService } from '@/common/audit/audit-log.service';
import { PAYMENT_CONSTANTS } from '../payment.constants';
import { PaymentOrderNotFoundError } from '../domain/errors/payment-domain.errors';
import {
  PAYMENT_GATEWAY_PORT,
  type PaymentGatewayPort,
} from '../domain/ports/payment-gateway.port';
import {
  PAYMENT_REPOSITORY_PORT,
  type PaymentRepositoryPort,
} from '../domain/ports/payment-repository.port';
import { PaymentMetricsService } from '../domain/services/payment-metrics.service';
import { assertAttemptTransition } from '../domain/state-machine/attempt-state-machine';
import { assertOrderTransition } from '../domain/state-machine/order-state-machine';
import type { PaymentAttemptRow } from '../domain/types/payment.types';
import { PaymentSettlementService, type SettlementOutcome } from './payment-settlement.service';

export type ReconcileOrderResult = {
  orderId: string;
  attemptId: string;
  providerStatus: string;
  settlementOutcome: SettlementOutcome | 'unchanged' | 'marked_expired_or_cancelled';
};

@Injectable()
export class PaymentReconciliationService {
  constructor(
    @Inject(PAYMENT_REPOSITORY_PORT)
    private readonly repository: PaymentRepositoryPort,
    @Inject(PAYMENT_GATEWAY_PORT)
    private readonly gateway: PaymentGatewayPort,
    private readonly settlementService: PaymentSettlementService,
    private readonly metrics: PaymentMetricsService,
    private readonly auditLog: AuditLogService,
    @InjectPinoLogger(PaymentReconciliationService.name)
    private readonly logger: PinoLogger,
  ) {}

  async reconcileOrder(
    orderId: string,
    actor?: { adminUserId: string; ipAddress?: string | null },
  ): Promise<ReconcileOrderResult> {
    const order = await this.repository.findOrderById(orderId);
    if (!order) {
      throw new PaymentOrderNotFoundError(orderId);
    }

    const attempt = await this.repository.findLatestAttemptForOrder(orderId);
    if (!attempt || attempt.providerOrderCode === null) {
      throw new PaymentOrderNotFoundError(orderId);
    }

    const result = await this.reconcileAttempt(attempt);

    if (actor) {
      await this.auditLog.record({
        domain: 'payment',
        action: 'payment.order.reconcile',
        eventType: 'payment_admin_reconcile',
        actorId: actor.adminUserId,
        subjectUserId: order.userId,
        ipAddress: actor.ipAddress ?? null,
        metadata: {
          orderId,
          attemptId: attempt.attemptId,
          providerStatus: result.providerStatus,
          settlementOutcome: result.settlementOutcome,
        },
      });
    }

    return result;
  }

  async reconcilePendingBatch(): Promise<{
    scanned: number;
    recovered: number;
    expiredOrCancelled: number;
    failed: number;
  }> {
    const now = Date.now();
    const pendingOlderThanIso = new Date(
      now - PAYMENT_CONSTANTS.RECONCILE_PENDING_MIN_AGE_MS,
    ).toISOString();
    const expiredSinceIso = new Date(
      now - PAYMENT_CONSTANTS.RECONCILE_EXPIRED_LOOKBACK_MS,
    ).toISOString();

    const candidates = await this.repository.findReconciliationCandidates({
      provider: this.gateway.provider,
      pendingOlderThanIso,
      expiredSinceIso,
      limit: PAYMENT_CONSTANTS.RECONCILE_BATCH_SIZE,
    });

    let recovered = 0;
    let expiredOrCancelled = 0;
    let failed = 0;

    for (const attempt of candidates) {
      try {
        const outcome = await this.reconcileAttempt(attempt);
        if (
          outcome.settlementOutcome === 'fulfilled' ||
          outcome.settlementOutcome === 'fulfillment_failed' ||
          outcome.settlementOutcome === 'requires_review'
        ) {
          recovered += 1;
        } else if (outcome.settlementOutcome === 'marked_expired_or_cancelled') {
          expiredOrCancelled += 1;
        }
      } catch (error) {
        failed += 1;
        this.logger.warn({
          event: 'payment_reconciliation_attempt_failed',
          orderId: attempt.orderId,
          attemptId: attempt.attemptId,
          providerOrderCode: attempt.providerOrderCode,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { scanned: candidates.length, recovered, expiredOrCancelled, failed };
  }

  async expireOverdueAndRecoverOrphans(): Promise<{
    expiredPending: number;
    recoveredOrphans: number;
  }> {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const orphanCutoffIso = new Date(now - PAYMENT_CONSTANTS.ORPHAN_INITIATED_AGE_MS).toISOString();

    const expiredAttempts = await this.repository.findExpiredPendingAttempts(
      nowIso,
      PAYMENT_CONSTANTS.RECONCILE_BATCH_SIZE,
    );

    let expiredPending = 0;
    for (const attempt of expiredAttempts) {
      const transitioned = await this.markAttemptAndOrderExpired(attempt, nowIso);
      if (transitioned) expiredPending += 1;
    }

    const stuckInitiated = await this.repository.findStuckInitiatedAttempts(
      orphanCutoffIso,
      PAYMENT_CONSTANTS.RECONCILE_BATCH_SIZE,
    );

    let recoveredOrphans = 0;
    for (const attempt of stuckInitiated) {
      try {
        if (attempt.providerOrderCode !== null) {
          const status = await this.gateway
            .getPaymentStatus(attempt.providerOrderCode)
            .catch(() => null);

          if (status?.status === 'PAID') {
            await this.settlementService.settleFromReconciliation(attempt, status);
            this.metrics.recordReconciliationRecovered(attempt.provider);
            recoveredOrphans += 1;
            continue;
          }

          if (status?.status === 'PENDING') {
            await this.gateway
              .cancelCheckout({
                providerOrderCode: attempt.providerOrderCode,
                reason: 'Orphaned checkout cleanup',
              })
              .catch(() => undefined);
          }
        }

        await this.markAttemptAndOrderExpired(attempt, nowIso);
        recoveredOrphans += 1;
      } catch (error) {
        this.logger.warn({
          event: 'payment_orphan_recovery_failed',
          orderId: attempt.orderId,
          attemptId: attempt.attemptId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { expiredPending, recoveredOrphans };
  }

  async runDailyIntegrityAudit(): Promise<{
    missingCoinLedgerCount: number;
    refundSumDriftCount: number;
  }> {
    const [missingLedger, refundDrift] = await Promise.all([
      this.repository.findFulfilledOrdersMissingCoinLedger(),
      this.repository.findOrdersWithRefundSumDrift(),
    ]);

    this.metrics.setAuditDrift('missing_coin_ledger', missingLedger.length);
    this.metrics.setAuditDrift('refund_sum_drift', refundDrift.length);

    for (const row of missingLedger) {
      this.logger.error({
        event: 'payment_audit_missing_coin_ledger',
        orderId: row.orderId,
        userId: row.userId,
      });
    }

    for (const row of refundDrift) {
      this.logger.error({
        event: 'payment_audit_refund_sum_drift',
        orderId: row.orderId,
        storedRefundedMinor: row.storedRefundedMinor,
        expectedRefundedMinor: row.expectedRefundedMinor,
      });
    }

    return {
      missingCoinLedgerCount: missingLedger.length,
      refundSumDriftCount: refundDrift.length,
    };
  }

  private async reconcileAttempt(attempt: PaymentAttemptRow): Promise<ReconcileOrderResult> {
    if (attempt.providerOrderCode === null) {
      return {
        orderId: attempt.orderId,
        attemptId: attempt.attemptId,
        providerStatus: 'UNKNOWN',
        settlementOutcome: 'unchanged',
      };
    }

    const providerStatus = await this.gateway.getPaymentStatus(attempt.providerOrderCode);

    if (providerStatus.status === 'PAID') {
      const settled = await this.settlementService.settleFromReconciliation(
        attempt,
        providerStatus,
      );
      if (
        settled.outcome === 'fulfilled' ||
        settled.outcome === 'fulfillment_failed' ||
        settled.outcome === 'requires_review'
      ) {
        this.metrics.recordReconciliationRecovered(attempt.provider);
      }
      return {
        orderId: attempt.orderId,
        attemptId: attempt.attemptId,
        providerStatus: providerStatus.status,
        settlementOutcome: settled.outcome,
      };
    }

    if (
      attempt.status === 'pending' &&
      (providerStatus.status === 'EXPIRED' || providerStatus.status === 'CANCELLED')
    ) {
      const nowIso = new Date().toISOString();
      const target = providerStatus.status === 'EXPIRED' ? 'expired' : 'cancelled';
      await this.repository.runInTransaction(async (tx) => {
        const locked = await this.repository.lockOrderAndAttemptInTx(
          tx,
          attempt.orderId,
          attempt.attemptId,
        );
        if (!locked || locked.attempt.status !== 'pending') return;
        assertAttemptTransition(locked.attempt.status, target);
        await this.repository.updateAttemptStatusInTx(tx, {
          attemptId: locked.attempt.attemptId,
          expectedStatus: locked.attempt.status,
          expectedVersion: locked.attempt.version,
          nextStatus: target,
          completedAt: nowIso,
        });
        if (locked.order.status === 'pending') {
          assertOrderTransition(locked.order.status, target);
          await this.repository.updateOrderStatusInTx(tx, {
            orderId: locked.order.orderId,
            expectedStatus: locked.order.status,
            expectedVersion: locked.order.version,
            nextStatus: target,
            ...(target === 'expired' ? { expiredAt: nowIso } : { cancelledAt: nowIso }),
          });
        }
      });

      return {
        orderId: attempt.orderId,
        attemptId: attempt.attemptId,
        providerStatus: providerStatus.status,
        settlementOutcome: 'marked_expired_or_cancelled',
      };
    }

    return {
      orderId: attempt.orderId,
      attemptId: attempt.attemptId,
      providerStatus: providerStatus.status,
      settlementOutcome: 'unchanged',
    };
  }

  private async markAttemptAndOrderExpired(
    attempt: PaymentAttemptRow,
    nowIso: string,
  ): Promise<boolean> {
    return this.repository.runInTransaction(async (tx) => {
      const locked = await this.repository.lockOrderAndAttemptInTx(
        tx,
        attempt.orderId,
        attempt.attemptId,
      );
      if (!locked) return false;
      if (locked.attempt.status !== 'pending' && locked.attempt.status !== 'initiated') {
        return false;
      }

      assertAttemptTransition(locked.attempt.status, 'expired');
      const updatedAttempt = await this.repository.updateAttemptStatusInTx(tx, {
        attemptId: locked.attempt.attemptId,
        expectedStatus: locked.attempt.status,
        expectedVersion: locked.attempt.version,
        nextStatus: 'expired',
        completedAt: nowIso,
      });

      if (!updatedAttempt) return false;

      if (locked.order.status === 'pending') {
        assertOrderTransition(locked.order.status, 'expired');
        await this.repository.updateOrderStatusInTx(tx, {
          orderId: locked.order.orderId,
          expectedStatus: locked.order.status,
          expectedVersion: locked.order.version,
          nextStatus: 'expired',
          expiredAt: nowIso,
        });
      }

      return true;
    });
  }
}

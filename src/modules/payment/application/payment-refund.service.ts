import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { AuditLogService } from '@/common/audit/audit-log.service';
import { getCorrelationId } from '@/common/interceptors/correlation-id';
import { PAYMENT_OUTBOX_EVENT_TYPES } from '../payment.constants';
import {
  PaymentOrderNotFoundError,
  PaymentRefundNotAllowedError,
  PaymentRefundNotFoundError,
  PaymentRefundSelfNotAllowedError,
} from '../domain/errors/payment-domain.errors';
import {
  PAYMENT_REPOSITORY_PORT,
  type PaymentRepositoryPort,
} from '../domain/ports/payment-repository.port';
import { PaymentMetricsService } from '../domain/services/payment-metrics.service';
import { computeRefundClawback } from '../domain/services/refund-clawback.policy';
import { assertOrderTransition } from '../domain/state-machine/order-state-machine';
import { assertRefundTransition } from '../domain/state-machine/refund-state-machine';
import type {
  PaymentOrderRow,
  PaymentRefundMethod,
  PaymentRefundRow,
} from '../domain/types/payment.types';
import { resolveTotalCoinsFromGrantConfig } from '../infrastructure/fulfillment/coin-pack-fulfillment.adapter';
import { PaymentFulfillmentRegistry } from '../infrastructure/fulfillment/payment-fulfillment.registry';

const REFUNDABLE_ORDER_STATUSES = new Set([
  'fulfilled',
  'partially_refunded',
  'fulfillment_failed',
  'requires_review',
]);

@Injectable()
export class PaymentRefundService {
  constructor(
    @Inject(PAYMENT_REPOSITORY_PORT)
    private readonly repository: PaymentRepositoryPort,
    private readonly fulfillmentRegistry: PaymentFulfillmentRegistry,
    private readonly metrics: PaymentMetricsService,
    private readonly auditLog: AuditLogService,
    @InjectPinoLogger(PaymentRefundService.name)
    private readonly logger: PinoLogger,
  ) {}

  async initiateRefund(params: {
    orderId: string;
    amountMinor: number;
    reason: string;
    refundMethod: PaymentRefundMethod;
    allowPartialClawback: boolean;
    adminUserId: string;
    ipAddress?: string | null;
  }): Promise<PaymentRefundRow> {
    const orderPreview = await this.repository.findOrderById(params.orderId);
    if (!orderPreview) {
      throw new PaymentOrderNotFoundError(params.orderId);
    }

    // ADR-0033 financial operation isolation: admins may never refund their own order.
    if (orderPreview.userId === params.adminUserId) {
      this.metrics.recordRefund('refused_self');
      await this.auditLog.record({
        domain: 'payment',
        action: 'payment.refund.self_refused',
        eventType: 'payment_refund_self_refused',
        actorId: params.adminUserId,
        subjectUserId: orderPreview.userId,
        ipAddress: params.ipAddress ?? null,
        metadata: { orderId: params.orderId, amountMinor: params.amountMinor },
      });
      throw new PaymentRefundSelfNotAllowedError(params.adminUserId);
    }

    const latestAttempt = await this.repository.findLatestAttemptForOrder(params.orderId);
    if (!latestAttempt) {
      throw new PaymentOrderNotFoundError(params.orderId);
    }

    const now = new Date();
    const refund = await this.repository.runInTransaction(async (tx) => {
      const order = await this.repository.lockOrderInTx(tx, params.orderId);
      if (!order) {
        throw new PaymentOrderNotFoundError(params.orderId);
      }
      if (!REFUNDABLE_ORDER_STATUSES.has(order.status)) {
        throw new PaymentRefundNotAllowedError(order.orderId, order.status);
      }

      const aggregates = await this.repository.getRefundAggregatesInTx(tx, order.orderId);
      const coinsWereGranted = order.orderType === 'coin_pack' && order.fulfillmentRef !== null;
      const totalGrantedCoins = coinsWereGranted
        ? resolveTotalCoinsFromGrantConfig(order.productSnapshot.grantConfig)
        : 0;

      const walletResult = (await tx.execute(sql<{ balance: number | string }>`
        SELECT balance
        FROM user_wallets
        WHERE user_id = ${order.userId}::uuid
        FOR UPDATE
      `)) as { rows: Array<{ balance: number | string }> };
      const currentWalletBalance = Number(walletResult.rows[0]?.balance ?? 0);

      const clawbackPlan = computeRefundClawback({
        orderAmountMinor: order.amountMinor,
        alreadyCommittedRefundMinor: aggregates.committedRefundMinor,
        requestedRefundMinor: params.amountMinor,
        totalGrantedCoins,
        alreadyClawedBackCoins: aggregates.clawedBackCoins,
        currentWalletBalance,
        allowPartialClawback: params.allowPartialClawback,
      });

      const insertedRefund = await this.repository.insertRefundInTx(tx, {
        orderId: order.orderId,
        attemptId: latestAttempt.attemptId,
        currency: order.currency,
        amountMinor: params.amountMinor,
        refundMethod: params.refundMethod,
        status: 'processing',
        reason: params.reason.trim(),
        clawbackCoins: clawbackPlan.actualClawbackCoins,
        unrecoveredCoins: clawbackPlan.unrecoveredCoins,
        initiatedByUserId: params.adminUserId,
        metadata: {
          allowPartialClawback: params.allowPartialClawback,
          targetClawbackCoins: clawbackPlan.targetClawbackCoins,
        },
      });

      let coinClawbackTxId: string | null = null;
      if (clawbackPlan.actualClawbackCoins > 0) {
        const fulfillmentHandler = this.fulfillmentRegistry.getHandler(order.orderType);
        const clawbackResult = await fulfillmentHandler.clawbackInTx(tx, {
          order,
          refund: insertedRefund,
          adminUserId: params.adminUserId,
          now,
        });
        coinClawbackTxId = clawbackResult.clawbackTxId;
        if (coinClawbackTxId) {
          await this.repository.attachRefundClawbackTxInTx(
            tx,
            insertedRefund.refundId,
            coinClawbackTxId,
          );
        }
      }

      await this.auditLog.recordWithExecutor(tx, {
        domain: 'payment',
        action: 'payment.refund.initiated',
        eventType: 'payment_refund_initiated',
        actorId: params.adminUserId,
        subjectUserId: order.userId,
        ipAddress: params.ipAddress ?? null,
        metadata: {
          orderId: order.orderId,
          refundId: insertedRefund.refundId,
          amountMinor: params.amountMinor,
          refundMethod: params.refundMethod,
          clawbackCoins: clawbackPlan.actualClawbackCoins,
          unrecoveredCoins: clawbackPlan.unrecoveredCoins,
          reason: params.reason.trim(),
        },
      });

      return {
        ...insertedRefund,
        coinClawbackTxId,
      };
    });

    this.metrics.recordRefund('initiated');
    return refund;
  }

  async completeRefund(params: {
    refundId: string;
    externalReference: string;
    adminUserId: string;
    ipAddress?: string | null;
  }): Promise<{ refund: PaymentRefundRow; order: PaymentOrderRow }> {
    const nowIso = new Date().toISOString();
    const correlationId = getCorrelationId() ?? null;

    const result = await this.repository.runInTransaction(async (tx) => {
      const refund = await this.repository.findRefundByIdInTx(tx, params.refundId);
      if (!refund) {
        throw new PaymentRefundNotFoundError(params.refundId);
      }

      const order = await this.repository.lockOrderInTx(tx, refund.orderId);
      if (!order) {
        throw new PaymentOrderNotFoundError(refund.orderId);
      }

      if (order.userId === params.adminUserId) {
        this.metrics.recordRefund('refused_self');
        throw new PaymentRefundSelfNotAllowedError(params.adminUserId);
      }

      assertRefundTransition(refund.status, 'completed');
      const completedRefund = await this.repository.updateRefundInTx(tx, {
        refundId: refund.refundId,
        expectedStatus: refund.status,
        nextStatus: 'completed',
        externalReference: params.externalReference.trim(),
        completedByUserId: params.adminUserId,
        completedAt: nowIso,
      });

      if (!completedRefund) {
        throw new PaymentRefundNotFoundError(params.refundId);
      }

      const nextRefundedMinor = order.refundedAmountMinor + completedRefund.amountMinor;
      const nextOrderStatus =
        nextRefundedMinor >= order.amountMinor ? 'refunded' : 'partially_refunded';

      assertOrderTransition(order.status, nextOrderStatus);
      const updatedOrder = await this.repository.updateOrderStatusInTx(tx, {
        orderId: order.orderId,
        expectedStatus: order.status,
        expectedVersion: order.version,
        nextStatus: nextOrderStatus,
        refundedAmountMinor: nextRefundedMinor,
      });

      if (!updatedOrder) {
        throw new PaymentOrderNotFoundError(order.orderId);
      }

      await this.repository.enqueueOutboxEventInTx(tx, {
        eventType: PAYMENT_OUTBOX_EVENT_TYPES.REFUND_COMPLETED,
        payload: {
          orderId: updatedOrder.orderId,
          refundId: completedRefund.refundId,
          userId: updatedOrder.userId,
          orderStatus: updatedOrder.status,
          amountMinor: completedRefund.amountMinor,
          currency: completedRefund.currency,
          productName: updatedOrder.productSnapshot.name,
          clawbackCoins: completedRefund.clawbackCoins,
          occurredAt: nowIso,
        },
        idempotencyKey: `payment:refund_completed:${completedRefund.refundId}`,
        correlationId,
      });

      await this.auditLog.recordWithExecutor(tx, {
        domain: 'payment',
        action: 'payment.refund.completed',
        eventType: 'payment_refund_completed',
        actorId: params.adminUserId,
        subjectUserId: updatedOrder.userId,
        ipAddress: params.ipAddress ?? null,
        metadata: {
          orderId: updatedOrder.orderId,
          refundId: completedRefund.refundId,
          amountMinor: completedRefund.amountMinor,
          externalReference: params.externalReference.trim(),
        },
      });

      return { refund: completedRefund, order: updatedOrder };
    });

    this.metrics.recordRefund('completed');
    return result;
  }

  async retryFulfillment(params: {
    orderId: string;
    adminUserId: string;
    ipAddress?: string | null;
  }): Promise<PaymentOrderRow> {
    const now = new Date();
    const nowIso = now.toISOString();
    const correlationId = getCorrelationId() ?? null;

    return this.repository.runInTransaction(async (tx) => {
      const order = await this.repository.lockOrderInTx(tx, params.orderId);
      if (!order) {
        throw new PaymentOrderNotFoundError(params.orderId);
      }

      if (order.status !== 'fulfillment_failed' && order.status !== 'requires_review') {
        throw new PaymentRefundNotAllowedError(order.orderId, order.status);
      }

      const fulfillmentHandler = this.fulfillmentRegistry.getHandler(order.orderType);
      const fulfillment = await this.repository.runInSavepoint(tx, 'admin_retry_fulfillment', () =>
        fulfillmentHandler.fulfillInTx(tx, order, now),
      );

      assertOrderTransition(order.status, 'fulfilled');
      const fulfilledOrder = await this.repository.updateOrderStatusInTx(tx, {
        orderId: order.orderId,
        expectedStatus: order.status,
        expectedVersion: order.version,
        nextStatus: 'fulfilled',
        fulfillmentRef: fulfillment.fulfillmentRef,
        failureReason: null,
        fulfilledAt: nowIso,
      });

      if (!fulfilledOrder) {
        throw new PaymentOrderNotFoundError(order.orderId);
      }

      await this.repository.enqueueOutboxEventInTx(tx, {
        eventType: PAYMENT_OUTBOX_EVENT_TYPES.ORDER_SETTLED,
        payload: {
          orderId: fulfilledOrder.orderId,
          userId: fulfilledOrder.userId,
          status: 'fulfilled',
          amountMinor: fulfilledOrder.amountMinor,
          currency: fulfilledOrder.currency,
          productName: fulfilledOrder.productSnapshot.name,
          fulfillmentRef: fulfillment.fulfillmentRef,
          coinsCredited: fulfillment.metadata?.coinsCredited,
          newBalance: fulfillment.metadata?.newBalance,
          occurredAt: nowIso,
        },
        idempotencyKey: `payment:settled:${fulfilledOrder.orderId}`,
        correlationId,
      });

      await this.auditLog.recordWithExecutor(tx, {
        domain: 'payment',
        action: 'payment.fulfillment.retried',
        eventType: 'payment_admin_retry_fulfillment',
        actorId: params.adminUserId,
        subjectUserId: fulfilledOrder.userId,
        ipAddress: params.ipAddress ?? null,
        metadata: {
          orderId: fulfilledOrder.orderId,
          fulfillmentRef: fulfillment.fulfillmentRef,
        },
      });

      this.logger.info({
        event: 'payment_admin_fulfillment_retried',
        orderId: fulfilledOrder.orderId,
        adminUserId: params.adminUserId,
      });

      return fulfilledOrder;
    });
  }
}

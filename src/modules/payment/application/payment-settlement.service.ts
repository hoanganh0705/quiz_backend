import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { paymentConfig, type PaymentConfig } from '@/core/config';
import { getCorrelationId } from '@/common/interceptors/correlation-id';

import { EntitlementService } from '@/modules/vip/application/entitlement.service';

import { PAYMENT_OUTBOX_EVENT_TYPES } from '../payment.constants';
import {
  PaymentGatewayUnavailableError,
  PaymentSignatureInvalidError,
} from '../domain/errors/payment-domain.errors';
import {
  PAYMENT_GATEWAY_PORT,
  type PaymentGatewayPort,
  type VerifyWebhookParams,
} from '../domain/ports/payment-gateway.port';
import {
  PAYMENT_REPOSITORY_PORT,
  type PaymentRepositoryPort,
} from '../domain/ports/payment-repository.port';
import {
  assertAttemptTransition,
  PAID_ATTEMPT_STATUSES,
} from '../domain/state-machine/attempt-state-machine';
import { assertOrderTransition } from '../domain/state-machine/order-state-machine';
import type {
  NormalizedWebhookEvent,
  PaymentAttemptRow,
  PaymentProvider,
  ProviderPaymentStatusResult,
} from '../domain/types/payment.types';
import { PaymentMetricsService } from '../domain/services/payment-metrics.service';
import { PaymentFulfillmentRegistry } from '../infrastructure/fulfillment/payment-fulfillment.registry';

export type SettlementOutcome =
  | 'probe'
  | 'duplicate'
  | 'unknown_order'
  | 'already_settled'
  | 'deferred_pullback'
  | 'pullback_not_paid'
  | 'fulfilled'
  | 'fulfillment_failed'
  | 'requires_review'
  | 'ignored';

export type SettlementResult = {
  outcome: SettlementOutcome;
  orderId?: string;
  attemptId?: string;
  orderType?: string;
  userId?: string;
};

@Injectable()
export class PaymentSettlementService {
  constructor(
    @Inject(PAYMENT_REPOSITORY_PORT)
    private readonly repository: PaymentRepositoryPort,
    @Inject(PAYMENT_GATEWAY_PORT)
    private readonly gateway: PaymentGatewayPort,
    private readonly fulfillmentRegistry: PaymentFulfillmentRegistry,
    @Inject(paymentConfig.KEY)
    private readonly config: PaymentConfig,
    @InjectPinoLogger(PaymentSettlementService.name)
    private readonly logger: PinoLogger,
    @Optional()
    private readonly metrics?: PaymentMetricsService,
    @Optional()
    private readonly entitlementService?: EntitlementService,
  ) {}

  async handleWebhook(
    providerParam: string,
    params: VerifyWebhookParams,
  ): Promise<SettlementResult> {
    const correlationId = getCorrelationId() ?? null;
    const provider = this.resolveProvider(providerParam);

    if (provider !== this.gateway.provider) {
      this.logger.warn({
        event: 'payment_webhook_provider_mismatch',
        requestedProvider: provider,
        activeProvider: this.gateway.provider,
        correlationId,
      });
      throw new PaymentSignatureInvalidError(provider);
    }

    let event: NormalizedWebhookEvent;
    try {
      event = this.gateway.verifyAndParseWebhook(params);
    } catch (error) {
      if (error instanceof PaymentSignatureInvalidError) {
        const hashId = createHash('sha256')
          .update(JSON.stringify(params.body ?? {}))
          .digest('hex')
          .slice(0, 32);

        await this.repository
          .recordInvalidWebhookAudit({
            provider,
            providerEventId: `${provider}:invalid:${hashId}`,
            eventType: `${provider}.webhook.invalid_signature`,
            signatureValid: false,
            processingStatus: 'ignored',
            payload: this.stripSensitiveKeys(params.body),
            errorMessage: error.message,
            correlationId,
          })
          .catch(() => undefined);

        this.metrics?.recordWebhookInvalidSignature(provider);

        this.logger.warn({
          event: 'payment_webhook_invalid_signature',
          provider,
          correlationId,
        });
      }
      throw error;
    }

    if (event.isProbe) {
      this.logger.info({
        event: 'payment_webhook_probe_accepted',
        provider: event.provider,
        providerOrderCode: event.providerOrderCode,
        correlationId,
      });
      return { outcome: 'probe' };
    }

    const result = await this.settleNormalizedEvent(event, { skipPullback: false, correlationId });
    this.metrics?.recordWebhookReceived(event.provider, result.outcome);
    if (result.outcome === 'fulfillment_failed') {
      this.metrics?.recordFulfillmentFailed(result.orderType ?? 'subscription_pass');
    } else if (result.outcome === 'requires_review') {
      this.metrics?.recordRequiresReview('settlement_anomaly');
    }
    return result;
  }

  async settleFromReconciliation(
    attempt: PaymentAttemptRow,
    providerStatus: ProviderPaymentStatusResult,
  ): Promise<SettlementResult> {
    const correlationId = getCorrelationId() ?? null;
    const event: NormalizedWebhookEvent = {
      provider: attempt.provider,
      providerEventId: `reconcile:${attempt.provider}:${attempt.providerOrderCode ?? attempt.attemptId}:${providerStatus.amountPaidMinor}`,
      eventType: `${attempt.provider}.reconciliation.paid`,
      isProbe: false,
      providerOrderCode: attempt.providerOrderCode,
      providerPaymentId: providerStatus.providerPaymentId ?? attempt.providerPaymentId,
      status: providerStatus.status,
      amountMinor: providerStatus.amountPaidMinor,
      currency: providerStatus.currency,
      occurredAt: providerStatus.paidAt,
      rawPayload: providerStatus.rawResponse,
    };

    return this.settleNormalizedEvent(event, { skipPullback: true, correlationId });
  }

  async settleDeferredEvent(event: NormalizedWebhookEvent): Promise<SettlementResult> {
    const correlationId = getCorrelationId() ?? null;
    const result = await this.settleNormalizedEvent(event, { skipPullback: false, correlationId });
    this.metrics?.recordWebhookReceived(event.provider, result.outcome);
    if (result.outcome === 'fulfillment_failed') {
      this.metrics?.recordFulfillmentFailed(result.orderType ?? 'subscription_pass');
    } else if (result.outcome === 'requires_review') {
      this.metrics?.recordRequiresReview('settlement_anomaly');
    }
    return result;
  }

  private async settleNormalizedEvent(
    event: NormalizedWebhookEvent,
    options: { skipPullback: boolean; correlationId: string | null },
  ): Promise<SettlementResult> {
    if (event.providerOrderCode === null) {
      return { outcome: 'unknown_order' };
    }

    const attemptSnapshot = await this.repository.findAttemptByProviderOrderCode(
      event.provider,
      event.providerOrderCode,
    );

    if (!attemptSnapshot) {
      await this.repository.runInTransaction(async (tx) => {
        await this.repository.insertWebhookEventIdempotentInTx(tx, {
          provider: event.provider,
          providerEventId: event.providerEventId,
          eventType: event.eventType,
          signatureValid: true,
          processingStatus: 'ignored',
          payload: event.rawPayload,
          errorMessage: 'attempt_not_found',
          correlationId: options.correlationId,
          processedAt: new Date().toISOString(),
        });
      });

      this.logger.warn({
        event: 'payment_webhook_unknown_order',
        provider: event.provider,
        providerOrderCode: event.providerOrderCode,
        correlationId: options.correlationId,
      });
      return { outcome: 'unknown_order' };
    }

    // Risk-tiered pull-back verification runs strictly OUTSIDE any DB transaction.
    const needsPullback =
      !options.skipPullback &&
      event.status === 'PAID' &&
      (event.amountMinor >= this.config.verifyPullbackThresholdVnd ||
        attemptSnapshot.status === 'expired' ||
        attemptSnapshot.status === 'cancelled');

    if (needsPullback) {
      try {
        const verifiedStatus = await this.gateway.getPaymentStatus(event.providerOrderCode);
        if (verifiedStatus.status !== 'PAID') {
          this.logger.warn({
            event: 'payment_webhook_pullback_mismatch',
            provider: event.provider,
            providerOrderCode: event.providerOrderCode,
            webhookStatus: event.status,
            gatewayStatus: verifiedStatus.status,
            correlationId: options.correlationId,
          });
          return {
            outcome: 'pullback_not_paid',
            orderId: attemptSnapshot.orderId,
            attemptId: attemptSnapshot.attemptId,
          };
        }
      } catch (error) {
        if (error instanceof PaymentGatewayUnavailableError) {
          // Defer verification to PaymentOutboxProcessor instead of failing the webhook ack.
          await this.repository.runInTransaction(async (tx) => {
            await this.repository.enqueueOutboxEventInTx(tx, {
              eventType: PAYMENT_OUTBOX_EVENT_TYPES.VERIFY_AND_SETTLE,
              payload: { normalizedEvent: event },
              idempotencyKey: `payment:verify:${event.providerEventId}`,
              correlationId: options.correlationId,
            });
          });
          this.logger.warn({
            event: 'payment_webhook_pullback_deferred',
            provider: event.provider,
            providerOrderCode: event.providerOrderCode,
            correlationId: options.correlationId,
          });
          return {
            outcome: 'deferred_pullback',
            orderId: attemptSnapshot.orderId,
            attemptId: attemptSnapshot.attemptId,
          };
        }
        throw error;
      }
    }

    // Single Atomic PostgreSQL Settlement Transaction
    const txResult = await this.repository.runInTransaction(
      async (tx): Promise<SettlementResult> => {
        const now = new Date();
        const nowIso = now.toISOString();

        const webhookInsert = await this.repository.insertWebhookEventIdempotentInTx(tx, {
          provider: event.provider,
          providerEventId: event.providerEventId,
          eventType: event.eventType,
          attemptId: attemptSnapshot.attemptId,
          signatureValid: true,
          processingStatus: 'received',
          payload: event.rawPayload,
          correlationId: options.correlationId,
        });

        if (!webhookInsert.inserted || !webhookInsert.row) {
          return {
            outcome: 'duplicate',
            orderId: attemptSnapshot.orderId,
            attemptId: attemptSnapshot.attemptId,
          };
        }

        const webhookEventId = webhookInsert.row.webhookEventId;

        const locked = await this.repository.lockOrderAndAttemptInTx(
          tx,
          attemptSnapshot.orderId,
          attemptSnapshot.attemptId,
        );

        if (!locked) {
          await this.repository.updateWebhookEventStatusInTx(tx, webhookEventId, 'ignored', {
            errorMessage: 'locked_order_missing',
            processedAt: nowIso,
          });
          return { outcome: 'unknown_order' };
        }

        const { order, attempt } = locked;

        if (PAID_ATTEMPT_STATUSES.has(attempt.status) || order.status === 'fulfilled') {
          await this.repository.updateWebhookEventStatusInTx(tx, webhookEventId, 'ignored', {
            errorMessage: 'already_settled',
            processedAt: nowIso,
          });
          return {
            outcome: 'already_settled',
            orderId: order.orderId,
            attemptId: attempt.attemptId,
          };
        }

        if (event.status !== 'PAID') {
          await this.repository.updateWebhookEventStatusInTx(tx, webhookEventId, 'ignored', {
            errorMessage: `non_paid_status:${event.status}`,
            processedAt: nowIso,
          });
          return {
            outcome: 'ignored',
            orderId: order.orderId,
            attemptId: attempt.attemptId,
          };
        }

        // 1. Amount / currency mismatch guard
        if (event.amountMinor !== attempt.amountMinor || event.currency !== attempt.currency) {
          assertAttemptTransition(attempt.status, 'amount_mismatch');
          await this.repository.updateAttemptStatusInTx(tx, {
            attemptId: attempt.attemptId,
            expectedStatus: attempt.status,
            expectedVersion: attempt.version,
            nextStatus: 'amount_mismatch',
            paidAmountMinor: event.amountMinor,
            completedAt: nowIso,
          });

          assertOrderTransition(order.status, 'requires_review');
          await this.repository.updateOrderStatusInTx(tx, {
            orderId: order.orderId,
            expectedStatus: order.status,
            expectedVersion: order.version,
            nextStatus: 'requires_review',
            failureReason: `amount_mismatch:expected=${attempt.amountMinor}${attempt.currency},actual=${event.amountMinor}${event.currency}`,
          });

          await this.repository.enqueueOutboxEventInTx(tx, {
            eventType: PAYMENT_OUTBOX_EVENT_TYPES.REQUIRES_REVIEW,
            payload: {
              orderId: order.orderId,
              userId: order.userId,
              reason: 'amount_mismatch',
              expectedAmountMinor: attempt.amountMinor,
              actualAmountMinor: event.amountMinor,
              currency: order.currency,
              occurredAt: nowIso,
            },
            idempotencyKey: `payment:review:${order.orderId}`,
            correlationId: options.correlationId,
          });

          await this.repository.updateWebhookEventStatusInTx(tx, webhookEventId, 'processed', {
            processedAt: nowIso,
          });

          return {
            outcome: 'requires_review',
            orderId: order.orderId,
            attemptId: attempt.attemptId,
          };
        }

        // 2. Late payment after local expiry/cancellation guard
        if (attempt.status === 'expired' || attempt.status === 'cancelled') {
          assertAttemptTransition(attempt.status, 'late_succeeded');
          await this.repository.updateAttemptStatusInTx(tx, {
            attemptId: attempt.attemptId,
            expectedStatus: attempt.status,
            expectedVersion: attempt.version,
            nextStatus: 'late_succeeded',
            paidAmountMinor: event.amountMinor,
            completedAt: nowIso,
          });

          assertOrderTransition(order.status, 'requires_review');
          await this.repository.updateOrderStatusInTx(tx, {
            orderId: order.orderId,
            expectedStatus: order.status,
            expectedVersion: order.version,
            nextStatus: 'requires_review',
            paidAt: nowIso,
            failureReason: `late_payment_after_${attempt.status}`,
          });

          await this.repository.enqueueOutboxEventInTx(tx, {
            eventType: PAYMENT_OUTBOX_EVENT_TYPES.REQUIRES_REVIEW,
            payload: {
              orderId: order.orderId,
              userId: order.userId,
              reason: `late_payment_after_${attempt.status}`,
              amountMinor: event.amountMinor,
              currency: order.currency,
              occurredAt: nowIso,
            },
            idempotencyKey: `payment:late:${order.orderId}`,
            correlationId: options.correlationId,
          });

          await this.repository.updateWebhookEventStatusInTx(tx, webhookEventId, 'processed', {
            processedAt: nowIso,
          });

          return {
            outcome: 'requires_review',
            orderId: order.orderId,
            attemptId: attempt.attemptId,
          };
        }

        // 3. Normal happy-path capture: pending → succeeded + paid → SAVEPOINT fulfillment
        assertAttemptTransition(attempt.status, 'succeeded');
        await this.repository.updateAttemptStatusInTx(tx, {
          attemptId: attempt.attemptId,
          expectedStatus: attempt.status,
          expectedVersion: attempt.version,
          nextStatus: 'succeeded',
          paidAmountMinor: event.amountMinor,
          completedAt: nowIso,
        });

        assertOrderTransition(order.status, 'paid');
        const paidOrder = await this.repository.updateOrderStatusInTx(tx, {
          orderId: order.orderId,
          expectedStatus: order.status,
          expectedVersion: order.version,
          nextStatus: 'paid',
          paidAt: nowIso,
        });

        if (!paidOrder) {
          throw new Error(`Failed to transition order '${order.orderId}' to paid`);
        }

        const fulfillmentHandler = this.fulfillmentRegistry.getHandler(paidOrder.orderType);

        try {
          const fulfillment = await this.repository.runInSavepoint(tx, 'order_fulfillment', () =>
            fulfillmentHandler.fulfillInTx(tx, paidOrder, now),
          );

          assertOrderTransition(paidOrder.status, 'fulfilled');
          await this.repository.updateOrderStatusInTx(tx, {
            orderId: paidOrder.orderId,
            expectedStatus: paidOrder.status,
            expectedVersion: paidOrder.version,
            nextStatus: 'fulfilled',
            fulfillmentRef: fulfillment.fulfillmentRef,
            fulfilledAt: nowIso,
          });

          await this.repository.enqueueOutboxEventInTx(tx, {
            eventType: PAYMENT_OUTBOX_EVENT_TYPES.ORDER_SETTLED,
            payload: {
              orderId: paidOrder.orderId,
              userId: paidOrder.userId,
              status: 'fulfilled',
              amountMinor: paidOrder.amountMinor,
              currency: paidOrder.currency,
              productName: paidOrder.productSnapshot.name,
              fulfillmentRef: fulfillment.fulfillmentRef,
              occurredAt: nowIso,
            },
            idempotencyKey: `payment:settled:${paidOrder.orderId}`,
            correlationId: options.correlationId,
          });

          await this.repository.updateWebhookEventStatusInTx(tx, webhookEventId, 'processed', {
            processedAt: nowIso,
          });

          return {
            outcome: 'fulfilled',
            orderId: paidOrder.orderId,
            attemptId: attempt.attemptId,
            userId: paidOrder.userId,
            orderType: paidOrder.orderType,
          };
        } catch (fulfillmentError) {
          const reason =
            fulfillmentError instanceof Error ? fulfillmentError.message : String(fulfillmentError);

          assertOrderTransition(paidOrder.status, 'fulfillment_failed');
          await this.repository.updateOrderStatusInTx(tx, {
            orderId: paidOrder.orderId,
            expectedStatus: paidOrder.status,
            expectedVersion: paidOrder.version,
            nextStatus: 'fulfillment_failed',
            failureReason: reason.slice(0, 500),
          });

          await this.repository.enqueueOutboxEventInTx(tx, {
            eventType: PAYMENT_OUTBOX_EVENT_TYPES.FULFILLMENT_FAILED,
            payload: {
              orderId: paidOrder.orderId,
              userId: paidOrder.userId,
              amountMinor: paidOrder.amountMinor,
              currency: paidOrder.currency,
              reason: reason.slice(0, 500),
              occurredAt: nowIso,
            },
            idempotencyKey: `payment:fulfillment_failed:${paidOrder.orderId}`,
            correlationId: options.correlationId,
          });

          await this.repository.updateWebhookEventStatusInTx(tx, webhookEventId, 'processed', {
            processedAt: nowIso,
          });

          this.logger.error({
            event: 'payment_fulfillment_failed_after_capture',
            orderId: paidOrder.orderId,
            userId: paidOrder.userId,
            reason,
            correlationId: options.correlationId,
          });

          return {
            outcome: 'fulfillment_failed',
            orderId: paidOrder.orderId,
            attemptId: attempt.attemptId,
            orderType: paidOrder.orderType,
          };
        }
      },
    );

    if (
      txResult.outcome === 'fulfilled' &&
      txResult.orderType === 'subscription_pass' &&
      txResult.userId
    ) {
      await this.entitlementService?.invalidateUserCache(txResult.userId);
    }

    return txResult;
  }

  private resolveProvider(providerParam: string): PaymentProvider {
    const normalized = providerParam.trim().toLowerCase();
    if (
      normalized === 'payos' ||
      normalized === 'stripe' ||
      normalized === 'paddle' ||
      normalized === 'fake'
    ) {
      return normalized;
    }
    return this.gateway.provider;
  }

  private stripSensitiveKeys(body: Record<string, unknown> | undefined): Record<string, unknown> {
    if (!body || typeof body !== 'object') return {};
    const sanitized: Record<string, unknown> = { ...body };
    delete sanitized.signature;
    return sanitized;
  }
}

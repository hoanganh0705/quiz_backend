import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { eq } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { users } from '@/core/database/schema';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { correlationIdStorage, createCorrelationId } from '@/common/interceptors/correlation-id';
import { BaseOutboxProcessor } from '@/common/outbox/base-outbox-processor';
import { CACHE_PROVIDER } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT } from '@/common/ports/redis-circuit.port';

import { COIN_DOMAIN_EVENT_BUS } from '@/modules/coins/domain/events/coin-domain-event-bus.port';
import { CoinGateway } from '@/modules/coins/transport/gateway/coin.gateway';
import { EmailService } from '@/modules/email/email.service';
import { NOTIFICATION_CHANNEL_SERVICE } from '@/modules/notification/domain/ports';

import { PaymentSettlementService } from '../../application/payment-settlement.service';
import {
  PAYMENT_CONSTANTS,
  PAYMENT_CRON_LOCK_KEYS,
  PAYMENT_CRON_LOCK_TTL_MS,
  PAYMENT_OUTBOX_EVENT_TYPES,
} from '../../payment.constants';

import type { DrizzleDB } from '@/core/database/database.module';
import type { BaseOutboxRow } from '@/common/outbox/base-outbox-processor';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisCircuitPort } from '@/common/ports/redis-circuit.port';
import type { CoinDomainEventBusPort } from '@/modules/coins/domain/events/coin-domain-event-bus.port';
import type { NotificationSenderPort } from '@/modules/notification/domain/ports';
import type { NormalizedWebhookEvent } from '../../domain/types/payment.types';

const PAYMENT_OUTBOX_BATCH_SIZE = 50;
const PAYMENT_OUTBOX_MAX_RETRIES = 8;
const PAYMENT_OUTBOX_BASE_DELAY_SECONDS = 30;

const readString = (value: unknown, fallback = ''): string =>
  typeof value === 'string' && value.length > 0 ? value : fallback;

@Injectable()
export class PaymentOutboxProcessorService extends BaseOutboxProcessor<BaseOutboxRow> {
  protected readonly batchSize = PAYMENT_OUTBOX_BATCH_SIZE;
  protected readonly maxRetries = PAYMENT_OUTBOX_MAX_RETRIES;
  protected readonly baseDelaySeconds = PAYMENT_OUTBOX_BASE_DELAY_SECONDS;
  protected readonly aggregateType = PAYMENT_CONSTANTS.OUTBOX_AGGREGATE_TYPE;
  protected readonly logPrefix = 'payment';

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(CACHE_PROVIDER) private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT) private readonly circuit: RedisCircuitPort,
    private readonly coinGateway: CoinGateway,
    @Inject(COIN_DOMAIN_EVENT_BUS)
    private readonly coinEventBus: CoinDomainEventBusPort,
    @Inject(NOTIFICATION_CHANNEL_SERVICE)
    private readonly notificationChannel: NotificationSenderPort,
    private readonly emailService: EmailService,
    private readonly settlementService: PaymentSettlementService,
    @InjectPinoLogger(PaymentOutboxProcessorService.name)
    private readonly logger: PinoLogger,
  ) {
    super();
  }

  @Cron('*/5 * * * * *')
  async processPendingEvents(): Promise<void> {
    const lockResult = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.circuit,
      metrics: undefined,
      lockKey: PAYMENT_CRON_LOCK_KEYS.OUTBOX_PROCESSOR,
      lockTtlMs: PAYMENT_CRON_LOCK_TTL_MS.OUTBOX_PROCESSOR,
      job: 'payment_outbox_processor',
    });

    if (!lockResult.acquired) {
      return;
    }

    try {
      const result = await this.runProcessPendingEvents(this.db);
      if (result.processed > 0) {
        this.logger.info({
          event: 'payment_outbox_processor_completed',
          processed: result.processed,
          failed: result.failed,
          movedToDlq: result.movedToDlq,
        });
      }
      if (result.failed > 0) {
        this.logger.error({
          event: 'payment_outbox_processor_failed',
          failed: result.failed,
          retried: result.retried,
          movedToDlq: result.movedToDlq,
        });
      }
    } finally {
      await this.cache
        .releaseAdvisoryLock(PAYMENT_CRON_LOCK_KEYS.OUTBOX_PROCESSOR, lockResult.token)
        .catch(() => undefined);
    }
  }

  @Cron('*/5 * * * *')
  async monitorDeadLetterQueue(): Promise<void> {
    const lockResult = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.circuit,
      metrics: undefined,
      lockKey: PAYMENT_CRON_LOCK_KEYS.OUTBOX_DLQ,
      lockTtlMs: PAYMENT_CRON_LOCK_TTL_MS.OUTBOX_PROCESSOR,
      job: 'payment_outbox_dlq_monitor',
    });

    if (!lockResult.acquired) {
      return;
    }

    try {
      const count = await this.runMonitorDeadLetterQueue(this.db);
      if (count > 0) {
        this.logger.error({
          event: 'payment_outbox_dlq_alert',
          totalDlqEvents: count,
        });
      }
    } finally {
      await this.cache
        .releaseAdvisoryLock(PAYMENT_CRON_LOCK_KEYS.OUTBOX_DLQ, lockResult.token)
        .catch(() => undefined);
    }
  }

  protected dispatch(row: BaseOutboxRow): Promise<void> {
    const correlationId = row.correlationId ?? createCorrelationId();
    return new Promise<void>((resolve, reject) => {
      correlationIdStorage.run({ correlationId }, () => {
        this.handleEvent(row).then(resolve).catch(reject);
      });
    });
  }

  private async handleEvent(row: BaseOutboxRow): Promise<void> {
    const payload = row.payload;

    switch (row.eventType) {
      case PAYMENT_OUTBOX_EVENT_TYPES.ORDER_SETTLED:
        await this.dispatchOrderSettled(payload);
        return;

      case PAYMENT_OUTBOX_EVENT_TYPES.VERIFY_AND_SETTLE: {
        const normalizedEvent = payload.normalizedEvent as NormalizedWebhookEvent | undefined;
        if (!normalizedEvent) {
          throw new Error('Missing normalizedEvent in payment.verify_and_settle payload');
        }
        await this.settlementService.settleDeferredEvent(normalizedEvent);
        return;
      }

      case PAYMENT_OUTBOX_EVENT_TYPES.FULFILLMENT_FAILED:
      case PAYMENT_OUTBOX_EVENT_TYPES.REQUIRES_REVIEW:
        await this.dispatchActionRequired(row.eventType, payload);
        return;

      case PAYMENT_OUTBOX_EVENT_TYPES.REFUND_COMPLETED:
        await this.dispatchRefundCompleted(payload);
        return;

      default:
        throw new Error(`Unsupported payment outbox eventType: ${row.eventType}`);
    }
  }

  private async dispatchOrderSettled(payload: Record<string, unknown>): Promise<void> {
    const userId = readString(payload.userId);
    const orderId = readString(payload.orderId);
    const amountMinor = Number(payload.amountMinor ?? 0);
    const currency = readString(payload.currency, 'VND');
    const productName = readString(payload.productName, 'Coin Pack');
    const coinsCredited =
      typeof payload.coinsCredited === 'number' ? payload.coinsCredited : undefined;
    const newBalance = typeof payload.newBalance === 'number' ? payload.newBalance : undefined;
    const occurredAt = readString(payload.occurredAt, new Date().toISOString());

    this.coinGateway.pushPaymentOrderUpdated({
      userId,
      orderId,
      status: 'fulfilled',
      amountMinor,
      currency,
      coinsCredited,
      newBalance,
      timestamp: occurredAt,
    });

    if (coinsCredited !== undefined && newBalance !== undefined) {
      this.coinEventBus.emitBalanceChanged({
        eventType: 'coin.balance_changed',
        userId,
        delta: coinsCredited,
        newBalance,
        reason: 'COIN_PACK_PURCHASE',
        referenceType: 'payment_order',
        referenceId: orderId,
        timestamp: new Date(occurredAt),
      });
    }

    await this.notificationChannel.send({
      userId,
      type: 'payment_succeeded',
      title: 'Payment confirmed',
      body: coinsCredited
        ? `Your purchase of ${productName} succeeded (+${coinsCredited.toLocaleString('en-US')} coins).`
        : `Your purchase of ${productName} succeeded.`,
      metadata: { orderId, amountMinor, currency, coinsCredited },
    });

    const userEmail = await this.lookupUserEmail(userId);
    if (userEmail) {
      await this.emailService.enqueuePaymentReceiptEmail(
        {
          email: userEmail,
          userId,
          kind: 'receipt',
          orderId,
          productName,
          amountMinor,
          currency,
          coinsDelta: coinsCredited,
          occurredAt,
        },
        `payment-receipt-${orderId}`,
      );
    }
  }

  private async dispatchActionRequired(
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const userId = readString(payload.userId);
    const orderId = readString(payload.orderId);
    const amountMinor = Number(payload.amountMinor ?? payload.actualAmountMinor ?? 0);
    const currency = readString(payload.currency, 'VND');
    const occurredAt = readString(payload.occurredAt, new Date().toISOString());
    const status =
      eventType === PAYMENT_OUTBOX_EVENT_TYPES.FULFILLMENT_FAILED
        ? 'fulfillment_failed'
        : 'requires_review';

    this.coinGateway.pushPaymentOrderUpdated({
      userId,
      orderId,
      status,
      amountMinor,
      currency,
      timestamp: occurredAt,
    });

    await this.notificationChannel.send({
      userId,
      type: 'payment_action_required',
      title: 'Payment received — finalizing order',
      body: `We received your payment for Order #${orderId.slice(0, 8)} and our team is finalizing your credit.`,
      metadata: { orderId, status, reason: payload.reason },
    });
  }

  private async dispatchRefundCompleted(payload: Record<string, unknown>): Promise<void> {
    const userId = readString(payload.userId);
    const orderId = readString(payload.orderId);
    const refundId = readString(payload.refundId);
    const status = readString(payload.orderStatus, 'refunded');
    const amountMinor = Number(payload.amountMinor ?? 0);
    const currency = readString(payload.currency, 'VND');
    const productName = readString(payload.productName, 'Coin Pack');
    const clawbackCoins =
      typeof payload.clawbackCoins === 'number' ? payload.clawbackCoins : undefined;
    const occurredAt = readString(payload.occurredAt, new Date().toISOString());

    this.coinGateway.pushPaymentOrderUpdated({
      userId,
      orderId,
      status,
      amountMinor,
      currency,
      timestamp: occurredAt,
    });

    if (clawbackCoins !== undefined && clawbackCoins > 0) {
      this.coinEventBus.emitBalanceChanged({
        eventType: 'coin.balance_changed',
        userId,
        delta: -clawbackCoins,
        newBalance: 0,
        reason: 'COIN_PACK_REFUND',
        referenceType: 'payment_order',
        referenceId: orderId,
        timestamp: new Date(occurredAt),
      });
    }

    await this.notificationChannel.send({
      userId,
      type: 'payment_refunded',
      title: 'Refund completed',
      body: `Your refund of ${amountMinor.toLocaleString('en-US')} ${currency} for Order #${orderId.slice(0, 8)} has been completed.`,
      metadata: { orderId, refundId, amountMinor, currency, clawbackCoins },
    });

    const userEmail = await this.lookupUserEmail(userId);
    if (userEmail) {
      await this.emailService.enqueuePaymentReceiptEmail(
        {
          email: userEmail,
          userId,
          kind: 'refund',
          orderId,
          productName,
          amountMinor,
          currency,
          coinsDelta: clawbackCoins,
          occurredAt,
        },
        `payment-refund-${refundId}`,
      );
    }
  }

  private async lookupUserEmail(userId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.userId, userId))
      .limit(1);
    return row?.email ?? null;
  }
}

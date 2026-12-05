import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT, type RedisCircuitPort } from '@/common/ports/redis-circuit.port';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';
import { PAYMENT_CRON_LOCK_KEYS, PAYMENT_CRON_LOCK_TTL_MS } from '../../payment.constants';
import { PaymentReconciliationService } from '../../application/payment-reconciliation.service';

@Injectable()
export class PaymentReconciliationScheduler {
  constructor(
    private readonly reconciliationService: PaymentReconciliationService,
    @Inject(CACHE_PROVIDER) private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT) private readonly circuit: RedisCircuitPort,
    @InjectPinoLogger(PaymentReconciliationScheduler.name)
    private readonly logger: PinoLogger,
  ) {}

  @Cron(process.env.PAYMENT_RECONCILE_CRON_OVERRIDE || '*/10 * * * *')
  async reconcilePendingOrders(): Promise<void> {
    const lockResult = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.circuit,
      metrics: undefined,
      lockKey: PAYMENT_CRON_LOCK_KEYS.RECONCILE,
      lockTtlMs: PAYMENT_CRON_LOCK_TTL_MS.RECONCILE,
      job: 'payment_reconciliation_scheduler',
    });

    if (!lockResult.acquired) {
      return;
    }

    try {
      const summary = await this.reconciliationService.reconcilePendingBatch();
      if (summary.scanned > 0) {
        this.logger.info({
          event: 'payment_reconciliation_completed',
          ...summary,
        });
      }
    } catch (error) {
      this.logger.error({
        event: 'payment_reconciliation_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      await this.cache
        .releaseAdvisoryLock(PAYMENT_CRON_LOCK_KEYS.RECONCILE, lockResult.token)
        .catch(() => undefined);
    }
  }
}

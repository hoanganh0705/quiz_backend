import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT, type RedisCircuitPort } from '@/common/ports/redis-circuit.port';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';
import { PAYMENT_CRON_LOCK_KEYS, PAYMENT_CRON_LOCK_TTL_MS } from '../../payment.constants';
import { PaymentReconciliationService } from '../../application/payment-reconciliation.service';

@Injectable()
export class PaymentAuditScheduler {
  constructor(
    private readonly reconciliationService: PaymentReconciliationService,
    @Inject(CACHE_PROVIDER) private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT) private readonly circuit: RedisCircuitPort,
    @InjectPinoLogger(PaymentAuditScheduler.name)
    private readonly logger: PinoLogger,
  ) {}

  @Cron('30 2 * * *')
  async auditPaymentLedgerParity(): Promise<void> {
    const lockResult = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.circuit,
      metrics: undefined,
      lockKey: PAYMENT_CRON_LOCK_KEYS.AUDIT,
      lockTtlMs: PAYMENT_CRON_LOCK_TTL_MS.AUDIT,
      job: 'payment_audit_scheduler',
    });

    if (!lockResult.acquired) {
      return;
    }

    try {
      const summary = await this.reconciliationService.runDailyIntegrityAudit();
      if (summary.missingCoinLedgerCount > 0 || summary.refundSumDriftCount > 0) {
        this.logger.warn({
          event: 'payment_audit_completed_with_drift',
          ...summary,
        });
      } else {
        this.logger.info({
          event: 'payment_audit_passed',
        });
      }
    } catch (error) {
      this.logger.error({
        event: 'payment_audit_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      await this.cache
        .releaseAdvisoryLock(PAYMENT_CRON_LOCK_KEYS.AUDIT, lockResult.token)
        .catch(() => undefined);
    }
  }
}

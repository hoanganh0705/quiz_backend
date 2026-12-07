import { Injectable, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { MetricsRegistry } from '@/core/observability/metrics.registry';

import type { CoinSpendCategory } from '../ports/coin-spend.port';
import type { CoinReason } from '../types/coin.types';

@Injectable()
export class CoinMetricsService {
  constructor(
    @InjectPinoLogger(CoinMetricsService.name)
    private readonly logger: PinoLogger,
    @Optional()
    private readonly registry?: MetricsRegistry,
  ) {}

  recordEventProcessed(reason: CoinReason): void {
    this.registry?.incCoinCounter('eventsProcessed', { reason, outcome: 'committed' });
    this.logger.info({
      metric: 'coin_events_processed_total',
      metricType: 'counter',
      increment: 1,
      event: 'coin_event_processed',
      reason,
      outcome: 'committed',
    });
  }

  recordEventTruncatedByCap(reason: CoinReason): void {
    this.registry?.incCoinCounter('eventsProcessed', { reason, outcome: 'truncated_by_cap' });
    this.logger.warn({
      metric: 'coin_events_processed_total',
      metricType: 'counter',
      increment: 1,
      event: 'coin_event_truncated_by_cap',
      reason,
      outcome: 'truncated_by_cap',
    });
  }

  recordEventRejectedValidation(reason: string): void {
    this.registry?.incCoinCounter('eventsProcessed', { reason, outcome: 'rejected_validation' });
    this.logger.warn({
      metric: 'coin_events_processed_total',
      metricType: 'counter',
      increment: 1,
      event: 'coin_event_rejected_validation',
      reason,
      outcome: 'rejected_validation',
    });
  }

  recordWalletBalanceDrift(): void {
    this.registry?.incCoinCounter('walletBalanceDrift');
    this.logger.error({
      metric: 'coin_wallet_balance_drift_total',
      metricType: 'counter',
      increment: 1,
      event: 'coin_wallet_balance_drift_detected',
    });
  }

  recordInsufficientCoins(category: CoinSpendCategory): void {
    this.registry?.incCoinCounter('insufficientErrors', { category });
    this.logger.warn({
      metric: 'coin_insufficient_errors_total',
      metricType: 'counter',
      increment: 1,
      event: 'coin_insufficient_error',
      category,
    });
  }

  recordAdminAdjustmentOk(): void {
    this.registry?.incCoinCounter('adminAdjustments', { outcome: 'ok' });
    this.logger.info({
      metric: 'coin_admin_adjustments_total',
      metricType: 'counter',
      increment: 1,
      event: 'coin_admin_adjustment_ok',
      outcome: 'ok',
    });
  }

  recordAdminAdjustmentRefused(): void {
    this.registry?.incCoinCounter('adminAdjustments', { outcome: 'refused' });
    this.logger.warn({
      metric: 'coin_admin_adjustments_total',
      metricType: 'counter',
      increment: 1,
      event: 'coin_admin_adjustment_refused',
      outcome: 'refused',
    });
  }
}

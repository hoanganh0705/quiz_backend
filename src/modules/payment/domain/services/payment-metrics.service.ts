import { Injectable, Optional } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { MetricsRegistry } from '@/core/observability/metrics.registry';

@Injectable()
export class PaymentMetricsService {
  constructor(
    @InjectPinoLogger(PaymentMetricsService.name)
    private readonly logger: PinoLogger,
    @Optional()
    private readonly registry?: MetricsRegistry,
  ) {}

  recordOrderCreated(provider: string, productType: string): void {
    this.registry?.incPaymentCounter('ordersCreated', { provider, product_type: productType });
  }

  recordWebhookReceived(provider: string, outcome: string): void {
    this.registry?.incPaymentCounter('webhooksReceived', { provider, outcome });
  }

  recordWebhookInvalidSignature(provider: string): void {
    this.registry?.incPaymentCounter('webhookInvalidSig', { provider });
    this.logger.warn({
      metric: 'quiz_payment_webhook_invalid_sig_total',
      provider,
      event: 'payment_webhook_invalid_sig_metric',
    });
  }

  recordFulfillmentFailed(orderType: string): void {
    this.registry?.incPaymentCounter('fulfillmentFailed', { order_type: orderType });
    this.logger.error({
      metric: 'quiz_payment_fulfillment_failed_total',
      orderType,
      event: 'payment_fulfillment_failed_metric',
    });
  }

  recordRequiresReview(reason: string): void {
    this.registry?.incPaymentCounter('requiresReview', { reason });
    this.logger.error({
      metric: 'quiz_payment_requires_review_total',
      reason,
      event: 'payment_requires_review_metric',
    });
  }

  recordReconciliationRecovered(provider: string): void {
    this.registry?.incPaymentCounter('reconciliationRecovered', { provider });
    this.logger.warn({
      metric: 'quiz_payment_reconciliation_recovered_total',
      provider,
      event: 'payment_reconciliation_recovered_metric',
    });
  }

  recordRefund(outcome: 'initiated' | 'completed' | 'refused_self'): void {
    this.registry?.incPaymentCounter('refundsTotal', { outcome });
  }

  setAuditDrift(kind: 'missing_coin_ledger' | 'refund_sum_drift', count: number): void {
    this.registry?.setPaymentAuditDrift(kind, count);
  }

  observeGatewayLatency(
    provider: string,
    operation: string,
    outcome: 'ok' | 'error',
    durationMs: number,
  ): void {
    this.registry?.observePaymentGatewayLatency(
      { provider, operation, outcome },
      Math.max(0, durationMs) / 1000,
    );
  }
}

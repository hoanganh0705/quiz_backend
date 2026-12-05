import { Module, type Type } from '@nestjs/common';
import { paymentConfig, type PaymentConfig } from '@/core/config';
import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';
import { CoinModule } from '@/modules/coins/coin.module';
import { EmailModule } from '@/modules/email/email.module';
import { NotificationModule } from '@/modules/notification/notification.module';
import { PAYMENT_GATEWAY_PORT } from './domain/ports/payment-gateway.port';
import { PAYMENT_REPOSITORY_PORT } from './domain/ports/payment-repository.port';
import { PayosGatewayAdapter } from './infrastructure/gateways/payos-gateway.adapter';
import { FakePaymentGatewayAdapter } from './infrastructure/gateways/fake-payment-gateway.adapter';
import { PaymentRepository } from './infrastructure/repositories/payment.repository';
import { CoinPackFulfillmentAdapter } from './infrastructure/fulfillment/coin-pack-fulfillment.adapter';
import { PaymentFulfillmentRegistry } from './infrastructure/fulfillment/payment-fulfillment.registry';
import { PaymentOutboxProcessorService } from './infrastructure/outbox/payment-outbox-processor.service';
import { PaymentExpiryScheduler } from './infrastructure/schedulers/payment-expiry.scheduler';
import { PaymentReconciliationScheduler } from './infrastructure/schedulers/payment-reconciliation.scheduler';
import { PaymentAuditScheduler } from './infrastructure/schedulers/payment-audit.scheduler';
import { PaymentMetricsService } from './domain/services/payment-metrics.service';
import { PaymentCatalogService } from './application/payment-catalog.service';
import { PaymentCheckoutService } from './application/payment-checkout.service';
import { PaymentSettlementService } from './application/payment-settlement.service';
import { PaymentReconciliationService } from './application/payment-reconciliation.service';
import { PaymentRefundService } from './application/payment-refund.service';
import { PaymentController } from './transport/controllers/payment.controller';
import { PaymentWebhookController } from './transport/controllers/payment-webhook.controller';
import { PaymentAdminController } from './transport/controllers/payment-admin.controller';
import { PaymentDevController } from './transport/controllers/payment-dev.controller';
import { PaymentPresenter } from './transport/presenters/payment.presenter';

const paymentControllers: Type<unknown>[] = [
  PaymentController,
  PaymentWebhookController,
  PaymentAdminController,
  ...(process.env.NODE_ENV === 'production' ? [] : [PaymentDevController]),
];

@Module({
  imports: [DatabaseModule, RedisModule, CoinModule, NotificationModule, EmailModule],
  controllers: paymentControllers,
  providers: [
    PaymentRepository,
    {
      provide: PAYMENT_REPOSITORY_PORT,
      useExisting: PaymentRepository,
    },
    PayosGatewayAdapter,
    FakePaymentGatewayAdapter,
    {
      provide: PAYMENT_GATEWAY_PORT,
      inject: [paymentConfig.KEY, PayosGatewayAdapter, FakePaymentGatewayAdapter],
      useFactory: (
        config: PaymentConfig,
        payosAdapter: PayosGatewayAdapter,
        fakeAdapter: FakePaymentGatewayAdapter,
      ) => (config.adapter === 'fake' ? fakeAdapter : payosAdapter),
    },
    CoinPackFulfillmentAdapter,
    PaymentFulfillmentRegistry,
    PaymentMetricsService,
    PaymentCatalogService,
    PaymentCheckoutService,
    PaymentSettlementService,
    PaymentReconciliationService,
    PaymentRefundService,
    PaymentOutboxProcessorService,
    PaymentExpiryScheduler,
    PaymentReconciliationScheduler,
    PaymentAuditScheduler,
    PaymentPresenter,
  ],
  exports: [
    PAYMENT_REPOSITORY_PORT,
    PAYMENT_GATEWAY_PORT,
    PaymentFulfillmentRegistry,
    PaymentMetricsService,
    PaymentCatalogService,
    PaymentCheckoutService,
    PaymentSettlementService,
    PaymentReconciliationService,
    PaymentRefundService,
  ],
})
export class PaymentModule {}

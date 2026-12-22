import { Module } from '@nestjs/common';

import { paymentConfig } from '@/core/config';
import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';

import { EmailModule } from '@/modules/email/email.module';
import { NotificationModule } from '@/modules/notification/notification.module';
import { VipPassFulfillmentAdapter } from '@/modules/vip/infrastructure/fulfillment/vip-pass-fulfillment.adapter';
import { VipModule } from '@/modules/vip/vip.module';

import { PaymentCatalogService } from './application/payment-catalog.service';
import { PaymentCheckoutService } from './application/payment-checkout.service';
import { PaymentReconciliationService } from './application/payment-reconciliation.service';
import { PaymentRefundService } from './application/payment-refund.service';
import { PaymentSettlementService } from './application/payment-settlement.service';
import { PAYMENT_GATEWAY_PORT } from './domain/ports/payment-gateway.port';
import { PAYMENT_REPOSITORY_PORT } from './domain/ports/payment-repository.port';
import { PaymentMetricsService } from './domain/services/payment-metrics.service';
import { PaymentFulfillmentRegistry } from './infrastructure/fulfillment/payment-fulfillment.registry';
import { FakePaymentGatewayAdapter } from './infrastructure/gateways/fake-payment-gateway.adapter';
import { PayosGatewayAdapter } from './infrastructure/gateways/payos-gateway.adapter';
import { PaymentOutboxProcessorService } from './infrastructure/outbox/payment-outbox-processor.service';
import { PaymentRepository } from './infrastructure/repositories/payment.repository';
import { PaymentAuditScheduler } from './infrastructure/schedulers/payment-audit.scheduler';
import { PaymentExpiryScheduler } from './infrastructure/schedulers/payment-expiry.scheduler';
import { PaymentReconciliationScheduler } from './infrastructure/schedulers/payment-reconciliation.scheduler';
import { PaymentAdminController } from './transport/controllers/payment-admin.controller';
import { PaymentDevController } from './transport/controllers/payment-dev.controller';
import { PaymentWebhookController } from './transport/controllers/payment-webhook.controller';
import { PaymentController } from './transport/controllers/payment.controller';
import { PaymentPresenter } from './transport/presenters/payment.presenter';

import type { OnModuleInit, Type } from '@nestjs/common';
import type { PaymentConfig } from '@/core/config';

const paymentControllers: Type<unknown>[] = [
  PaymentController,
  PaymentWebhookController,
  PaymentAdminController,
  ...(process.env.NODE_ENV === 'production' ? [] : [PaymentDevController]),
];

@Module({
  imports: [DatabaseModule, RedisModule, NotificationModule, EmailModule, VipModule],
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
})
export class PaymentModule implements OnModuleInit {
  constructor(
    private readonly fulfillmentRegistry: PaymentFulfillmentRegistry,
    private readonly vipPassFulfillmentAdapter: VipPassFulfillmentAdapter,
  ) {}

  onModuleInit(): void {
    this.fulfillmentRegistry.register(this.vipPassFulfillmentAdapter);
  }
}

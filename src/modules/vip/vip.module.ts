import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';

import { EntitlementService } from './application/entitlement.service';
import { VIP_REPOSITORY_PORT } from './domain/ports/vip-repository.port';
import { VipPassFulfillmentAdapter } from './infrastructure/fulfillment/vip-pass-fulfillment.adapter';
import { VipRepository } from './infrastructure/repositories/vip.repository';
import { VipController } from './transport/controllers/vip.controller';

@Module({
  imports: [DatabaseModule, RedisModule],
  controllers: [VipController],
  providers: [
    VipRepository,
    {
      provide: VIP_REPOSITORY_PORT,
      useExisting: VipRepository,
    },
    EntitlementService,
    VipPassFulfillmentAdapter,
  ],
  exports: [EntitlementService, VIP_REPOSITORY_PORT, VipPassFulfillmentAdapter],
})
export class VipModule {}

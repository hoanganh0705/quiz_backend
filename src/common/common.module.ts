import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { AuditLogCleanupScheduler } from './audit/audit-log-cleanup.scheduler';
import { AuditLogService } from './audit/audit-log.service';
import {
  CommonExternalEventBus,
  EXTERNAL_EVENT_BUS,
  EXTERNAL_EVENT_BUS_CONSUMER_PORT,
  EXTERNAL_EVENT_BUS_PRODUCER_PORT,
} from './events/common-external-event-bus';
import { RetryQueueDrainScheduler } from './events/retry-queue-drain.scheduler';
import { JwtGuard } from './guards/jwt.guard';
import { SessionRevocationRegistry } from './guards/session-revocation.registry';
import { WsJwtGuard } from './guards/ws-jwt.guard';
import { WsThrottlerGuard } from './guards/ws-throttler.guard';
import { TRANSACTIONAL_CONTEXT, TransactionalContext } from './interceptors/transactional-context';
import { IdempotencyCleanupScheduler } from './outbox/idempotency-cleanup.scheduler';
import { OutboxCleanupScheduler } from './outbox/outbox-cleanup.scheduler';
import { IdGeneratorModule } from './utils/id-generator';

@Global()
@Module({
  imports: [JwtModule.register({}), IdGeneratorModule],
  providers: [
    SessionRevocationRegistry,
    JwtGuard,
    WsJwtGuard,
    WsThrottlerGuard,
    { provide: EXTERNAL_EVENT_BUS, useExisting: CommonExternalEventBus },
    { provide: EXTERNAL_EVENT_BUS_PRODUCER_PORT, useExisting: CommonExternalEventBus },
    { provide: EXTERNAL_EVENT_BUS_CONSUMER_PORT, useExisting: CommonExternalEventBus },
    CommonExternalEventBus,
    { provide: TRANSACTIONAL_CONTEXT, useExisting: TransactionalContext },
    TransactionalContext,
    AuditLogService,
    AuditLogCleanupScheduler,
    OutboxCleanupScheduler,
    IdempotencyCleanupScheduler,
    RetryQueueDrainScheduler,
  ],
  exports: [
    JwtModule,
    IdGeneratorModule,
    SessionRevocationRegistry,
    JwtGuard,
    WsJwtGuard,
    WsThrottlerGuard,
    EXTERNAL_EVENT_BUS,
    EXTERNAL_EVENT_BUS_PRODUCER_PORT,
    EXTERNAL_EVENT_BUS_CONSUMER_PORT,
    CommonExternalEventBus,
    TRANSACTIONAL_CONTEXT,
    TransactionalContext,
    AuditLogService,
    RetryQueueDrainScheduler,
  ],
})
export class CommonModule {}

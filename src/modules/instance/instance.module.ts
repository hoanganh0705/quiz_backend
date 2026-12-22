import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';

import { WsExceptionFilter } from '@/common/filters/ws-exception.filter';

import { AttemptModule } from '@/modules/attempt/attempt.module';
import { QuizModule } from '@/modules/quiz/quiz.module';
import { VipModule } from '@/modules/vip/vip.module';

import { InstanceApplicationService } from './application/instance.application.service';
import { InstanceAttemptEventBootstrapService } from './domain/events/instance-attempt-event-bootstrap.service';
import { INSTANCE_DOMAIN_EVENT_BUS } from './domain/events/instance-domain-event-bus.port';
import { InstanceDomainEventBus } from './domain/events/instance-domain.event-bus';
import { InstanceService } from './domain/instance.service';
import { QUIZ_INSTANCE_REPOSITORY_PORT, SOCKET_CONNECTION_REGISTRY_PORT } from './domain/ports';
import { QuizInstanceRepository } from './infrastructure/repositories/quiz-instance.repository';
import { RedisSocketConnectionRegistry } from './infrastructure/repositories/redis-socket-connection.registry';
import { InstanceAbandonmentSchedulerService } from './infrastructure/scheduler/instance-abandonment-scheduler.service';
import { InstanceCountdownSchedulerService } from './infrastructure/scheduler/instance-countdown-scheduler.service';
import { InstanceResponseMapper } from './mappers/instance-response.mapper';
import { InstanceController } from './transport/controller/instance.controller';
import { InstanceGateway } from './transport/gateway/instance.gateway';
import { InstancePresenter } from './transport/presenters/instance.presenter';

@Module({
  imports: [DatabaseModule, AttemptModule, QuizModule, VipModule],
  providers: [
    // Domain
    InstanceService,

    // Application
    InstanceApplicationService,

    // Event Bus
    InstanceDomainEventBus,

    InstanceAttemptEventBootstrapService,

    // Gateway
    InstanceGateway,

    // Mapper
    InstanceResponseMapper,

    // Presenter
    InstancePresenter,

    WsExceptionFilter,

    // Repository
    QuizInstanceRepository,

    InstanceCountdownSchedulerService,
    InstanceAbandonmentSchedulerService,

    RedisSocketConnectionRegistry,

    // Port bindings
    { provide: QUIZ_INSTANCE_REPOSITORY_PORT, useExisting: QuizInstanceRepository },
    { provide: INSTANCE_DOMAIN_EVENT_BUS, useExisting: InstanceDomainEventBus },
    { provide: SOCKET_CONNECTION_REGISTRY_PORT, useExisting: RedisSocketConnectionRegistry },
  ],
  controllers: [InstanceController],
  exports: [InstanceApplicationService, QUIZ_INSTANCE_REPOSITORY_PORT, INSTANCE_DOMAIN_EVENT_BUS],
})
export class InstanceModule {}

import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';

import { SocialModule } from '@/modules/social/social.module';

import { ChatApplicationService } from './application/chat-application.service';
import { CHAT_REALTIME_PORT, CHAT_REPOSITORY_PORT } from './domain/ports';
import { ChatService } from './domain/services/chat.service';
import { ChatPresenceService } from './infrastructure/presence/chat-presence.service';
import { ChatRepository } from './infrastructure/repositories/chat.repository';
import { ChatController } from './transport/controller/chat.controller';
import { ChatGateway } from './transport/gateway/chat.gateway';
import { ChatPresenter } from './transport/presenters/chat.presenter';

@Module({
  imports: [DatabaseModule, RedisModule, SocialModule],
  providers: [
    ChatApplicationService,
    ChatService,
    ChatRepository,
    ChatPresenceService,
    ChatPresenter,
    ChatGateway,
    { provide: CHAT_REPOSITORY_PORT, useExisting: ChatRepository },
    { provide: CHAT_REALTIME_PORT, useExisting: ChatGateway },
  ],
  controllers: [ChatController],
})
export class ChatModule {}

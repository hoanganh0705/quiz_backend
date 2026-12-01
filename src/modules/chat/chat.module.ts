import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';

import { SocialModule } from '@/modules/social/social.module';

import { ChatApplicationService } from './application/chat-application.service';
import { CHAT_REALTIME_PORT, CHAT_REPOSITORY_PORT } from './domain/ports';
import { ChatService } from './domain/services/chat.service';
import { ChatRepository } from './infrastructure/repositories/chat.repository';
import { ChatController } from './transport/controller/chat.controller';
import { ChatGateway } from './transport/gateway/chat.gateway';
import { ChatPresenter } from './transport/presenters/chat.presenter';

@Module({
  imports: [DatabaseModule, SocialModule],
  providers: [
    ChatApplicationService,
    ChatService,
    ChatRepository,
    ChatPresenter,
    ChatGateway,
    { provide: CHAT_REPOSITORY_PORT, useExisting: ChatRepository },
    { provide: CHAT_REALTIME_PORT, useExisting: ChatGateway },
  ],
  controllers: [ChatController],
  exports: [ChatService, ChatApplicationService, ChatGateway, CHAT_REPOSITORY_PORT],
})
export class ChatModule {}

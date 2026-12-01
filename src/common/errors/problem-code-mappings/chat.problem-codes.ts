import { HttpStatus } from '@nestjs/common';

import type { ProblemCodeInfo } from '../problem-code.types';

export const ChatProblemCodeMapping = {
  CHAT_NOT_FRIENDS: {
    status: HttpStatus.FORBIDDEN,
    title: 'Forbidden',
    typeUri: 'https://api.quiz.local/problems/chat-not-friends',
  },
  CHAT_BLOCKED: {
    status: HttpStatus.FORBIDDEN,
    title: 'Forbidden',
    typeUri: 'https://api.quiz.local/problems/chat-blocked',
  },
  CHAT_CONVERSATION_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    title: 'NotFound',
    typeUri: 'https://api.quiz.local/problems/chat-conversation-not-found',
  },
  CHAT_MESSAGE_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    title: 'NotFound',
    typeUri: 'https://api.quiz.local/problems/chat-message-not-found',
  },
  CHAT_MESSAGE_FORBIDDEN: {
    status: HttpStatus.FORBIDDEN,
    title: 'Forbidden',
    typeUri: 'https://api.quiz.local/problems/chat-message-forbidden',
  },
  CHAT_INVALID_CONTENT: {
    status: HttpStatus.BAD_REQUEST,
    title: 'BadRequest',
    typeUri: 'https://api.quiz.local/problems/chat-invalid-content',
  },
} as const satisfies Readonly<Record<string, ProblemCodeInfo>>;

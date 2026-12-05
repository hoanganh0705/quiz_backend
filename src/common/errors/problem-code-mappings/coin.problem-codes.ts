import type { ProblemCodeInfo } from '../problem-code.types';
import { HttpStatus } from '@nestjs/common';

export const CoinProblemCodeMapping = {
  INSUFFICIENT_COINS: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/insufficient-coins',
  },
  COIN_TIP_DAILY_CAP_EXCEEDED: {
    status: HttpStatus.TOO_MANY_REQUESTS,
    title: 'TooManyRequests',
    typeUri: 'https://api.quiz.local/problems/coin-tip-daily-cap-exceeded',
  },
  COIN_TIP_SELF_NOT_ALLOWED: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    title: 'UnprocessableEntity',
    typeUri: 'https://api.quiz.local/problems/coin-tip-self-not-allowed',
  },
  COIN_TIP_RECIPIENT_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    title: 'NotFound',
    typeUri: 'https://api.quiz.local/problems/coin-tip-recipient-not-found',
  },
  COIN_FLAIR_BADGE_NOT_OWNED: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    title: 'UnprocessableEntity',
    typeUri: 'https://api.quiz.local/problems/coin-flair-badge-not-owned',
  },
  COIN_SUPPRESS_QUIZ_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    title: 'NotFound',
    typeUri: 'https://api.quiz.local/problems/coin-suppress-quiz-not-found',
  },
  COIN_SUPPRESS_ALREADY_ACTIVE: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/coin-suppress-already-active',
  },
  COIN_ADMIN_ADJUSTMENT_REASON_REQUIRED: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    title: 'UnprocessableEntity',
    typeUri: 'https://api.quiz.local/problems/coin-admin-adjustment-reason-required',
  },
  COIN_ADMIN_SELF_ADJUSTMENT_NOT_ALLOWED: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    title: 'UnprocessableEntity',
    typeUri: 'https://api.quiz.local/problems/coin-admin-self-adjustment-not-allowed',
  },
  COIN_ADMIN_DAILY_CAP_EXCEEDED: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    title: 'UnprocessableEntity',
    typeUri: 'https://api.quiz.local/problems/coin-admin-daily-cap-exceeded',
  },
  COIN_SPEND_INVALID: {
    status: HttpStatus.BAD_REQUEST,
    title: 'BadRequest',
    typeUri: 'https://api.quiz.local/problems/coin-spend-invalid',
  },
  COIN_EVENT_INVALID: {
    status: HttpStatus.BAD_REQUEST,
    title: 'BadRequest',
    typeUri: 'https://api.quiz.local/problems/coin-event-invalid',
  },
  INSUFFICIENT_COINS_DEFERRED: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/insufficient-coins-deferred',
  },
  COIN_TRANSACTION_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    title: 'NotFound',
    typeUri: 'https://api.quiz.local/problems/coin-transaction-not-found',
  },
} as const satisfies Readonly<Record<string, ProblemCodeInfo>>;

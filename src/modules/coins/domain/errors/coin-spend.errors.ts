import { CoinDomainError } from './coin-domain.errors';

export { CoinDomainError };

export class InsufficientCoinsError extends CoinDomainError {
  readonly code = 'INSUFFICIENT_COINS';
  constructor(
    public readonly userId: string,
    public readonly currentBalance: number,
    public readonly required: number,
  ) {
    super(`INSUFFICIENT_COINS: user ${userId} has ${currentBalance} coins; ${required} required`);
  }
}

export class CoinTipDailyCapExceededError extends CoinDomainError {
  readonly code = 'COIN_TIP_DAILY_CAP_EXCEEDED';
  constructor(
    public readonly userId: string,
    public readonly tipCountToday: number,
    public readonly cap: number,
  ) {
    super(
      `COIN_TIP_DAILY_CAP_EXCEEDED: user ${userId} already sent ${tipCountToday} tips today (cap ${cap})`,
    );
  }
}

export class CoinTipSelfNotAllowedError extends CoinDomainError {
  readonly code = 'COIN_TIP_SELF_NOT_ALLOWED';
  constructor(public readonly userId: string) {
    super(`COIN_TIP_SELF_NOT_ALLOWED: user ${userId} cannot tip themselves`);
  }
}

export class CoinTipRecipientNotFoundError extends CoinDomainError {
  readonly code = 'COIN_TIP_RECIPIENT_NOT_FOUND';
  constructor(public readonly recipientUserId: string) {
    super(`COIN_TIP_RECIPIENT_NOT_FOUND: user ${recipientUserId} not found`);
  }
}

export class CoinFlairBadgeNotOwnedError extends CoinDomainError {
  readonly code = 'COIN_FLAIR_BADGE_NOT_OWNED';
  constructor(
    public readonly userId: string,
    public readonly userBadgeId: string,
  ) {
    super(`COIN_FLAIR_BADGE_NOT_OWNED: user ${userId} does not own userBadge ${userBadgeId}`);
  }
}

export class CoinSuppressQuizNotFoundError extends CoinDomainError {
  readonly code = 'COIN_SUPPRESS_QUIZ_NOT_FOUND';
  constructor(public readonly quizId: string) {
    super(`COIN_SUPPRESS_QUIZ_NOT_FOUND: quiz ${quizId} not found`);
  }
}

export class CoinSuppressAlreadyActiveError extends CoinDomainError {
  readonly code = 'COIN_SUPPRESS_ALREADY_ACTIVE';
  constructor(
    public readonly userId: string,
    public readonly quizId: string,
    public readonly expiresAtIso: string,
  ) {
    super(
      `COIN_SUPPRESS_ALREADY_ACTIVE: user ${userId} already suppresses quiz ${quizId} until ${expiresAtIso}`,
    );
  }
}

export class CoinAdminAdjustmentReasonRequiredError extends CoinDomainError {
  readonly code = 'COIN_ADMIN_ADJUSTMENT_REASON_REQUIRED';
  constructor(public readonly adminUserId: string) {
    super(
      `COIN_ADMIN_ADJUSTMENT_REASON_REQUIRED: admin ${adminUserId} must supply a non-empty reason`,
    );
  }
}

export class CoinAdminSelfAdjustmentError extends CoinDomainError {
  readonly code = 'COIN_ADMIN_SELF_ADJUSTMENT_NOT_ALLOWED';
  constructor(public readonly adminUserId: string) {
    super(
      `COIN_ADMIN_SELF_ADJUSTMENT_NOT_ALLOWED: admin ${adminUserId} cannot adjust their own balance`,
    );
  }
}

export class CoinAdminDailyCapExceededError extends CoinDomainError {
  readonly code = 'COIN_ADMIN_DAILY_CAP_EXCEEDED';
  constructor(
    public readonly adminUserId: string,
    public readonly dailySum: number,
    public readonly requested: number,
    public readonly cap: number,
  ) {
    super(
      `COIN_ADMIN_DAILY_CAP_EXCEEDED: admin ${adminUserId} has already adjusted ${dailySum} coins today; adding ${requested} would exceed the cap of ${cap}`,
    );
  }
}

export class CoinSpendValidationError extends CoinDomainError {
  readonly code = 'COIN_SPEND_INVALID';
  constructor(message: string) {
    super(message);
  }
}

export class CoinEventValidationError extends CoinDomainError {
  readonly code = 'COIN_EVENT_INVALID';
  constructor(message: string) {
    super(message);
  }
}

export class InsufficientCoinsDeferredError extends CoinDomainError {
  readonly code = 'INSUFFICIENT_COINS_DEFERRED';
  constructor(
    public readonly userId: string,
    public readonly required: number,
  ) {
    super('INSUFFICIENT_COINS_DEFERRED');
  }
}

export class CoinTransactionNotFoundError extends CoinDomainError {
  readonly code = 'COIN_TRANSACTION_NOT_FOUND';
  constructor(public readonly transactionId: string) {
    super(`COIN_TRANSACTION_NOT_FOUND: transaction ${transactionId} does not exist`);
  }
}

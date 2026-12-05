import { BaseDomainException } from '@/common/errors/base-domain.exception';

export abstract class PaymentDomainError extends BaseDomainException {}

export class PaymentsDisabledError extends PaymentDomainError {
  readonly code = 'PAYMENTS_DISABLED';

  constructor() {
    super('Payments are currently disabled. Please try again later.');
  }
}

export class PaymentInvalidIdempotencyKeyError extends PaymentDomainError {
  readonly code = 'PAYMENT_INVALID_IDEMPOTENCY_KEY';

  constructor(detail = 'Idempotency-Key header must be a valid non-empty string (max 200 chars).') {
    super(detail);
  }
}

export class PaymentProductNotFoundError extends PaymentDomainError {
  readonly code = 'PAYMENT_PRODUCT_NOT_FOUND';

  constructor(identifier: string) {
    super(`Payment product '${identifier}' was not found.`);
  }
}

export class PaymentProductInactiveError extends PaymentDomainError {
  readonly code = 'PAYMENT_PRODUCT_INACTIVE';

  constructor(sku: string) {
    super(`Payment product '${sku}' is no longer available for purchase.`);
  }
}

export class PaymentOrderNotFoundError extends PaymentDomainError {
  readonly code = 'PAYMENT_ORDER_NOT_FOUND';

  constructor(orderId: string) {
    super(`Payment order '${orderId}' was not found.`);
  }
}

export class PaymentOrderNotCancellableError extends PaymentDomainError {
  readonly code = 'PAYMENT_ORDER_NOT_CANCELLABLE';

  constructor(orderId: string, status: string) {
    super(`Payment order '${orderId}' cannot be cancelled in status '${status}'.`);
  }
}

export class PaymentWalletCapExceededError extends PaymentDomainError {
  readonly code = 'PAYMENT_WALLET_CAP_EXCEEDED';

  constructor(currentBalance: number, grantCoins: number, maxBalance: number) {
    super(
      `Crediting ${grantCoins} coins to current balance ${currentBalance} would exceed the maximum wallet cap of ${maxBalance}.`,
    );
  }
}

export class PaymentTooManyPendingOrdersError extends PaymentDomainError {
  readonly code = 'PAYMENT_TOO_MANY_PENDING_ORDERS';

  constructor(limit: number) {
    super(`You already have ${limit} active pending payment orders. Complete or cancel one first.`);
  }
}

export class PaymentCheckoutInProgressError extends PaymentDomainError {
  readonly code = 'PAYMENT_CHECKOUT_IN_PROGRESS';

  constructor(idempotencyKey: string) {
    super(`Checkout for idempotency key '${idempotencyKey}' is currently being initialized.`);
  }
}

export class PaymentInvalidStateTransitionError extends PaymentDomainError {
  readonly code = 'PAYMENT_INVALID_STATE_TRANSITION';

  constructor(entity: 'order' | 'attempt' | 'refund', from: string, to: string) {
    super(`Invalid payment ${entity} transition from '${from}' to '${to}'.`);
  }
}

export class PaymentConcurrentModificationError extends PaymentDomainError {
  readonly code = 'PAYMENT_CONCURRENT_MODIFICATION';

  constructor(entity: 'order' | 'attempt' | 'refund', id: string) {
    super(`Payment ${entity} '${id}' was modified concurrently. Please retry.`);
  }
}

export class PaymentSignatureInvalidError extends PaymentDomainError {
  readonly code = 'PAYMENT_SIGNATURE_INVALID';

  constructor(provider: string) {
    super(`Invalid webhook signature for payment provider '${provider}'.`);
  }
}

export class PaymentGatewayUnavailableError extends PaymentDomainError {
  readonly code = 'PAYMENT_GATEWAY_UNAVAILABLE';

  constructor(provider: string, detail?: string) {
    super(
      detail
        ? `Payment gateway '${provider}' is temporarily unavailable: ${detail}`
        : `Payment gateway '${provider}' is temporarily unavailable.`,
    );
  }
}

export class PaymentRefundNotFoundError extends PaymentDomainError {
  readonly code = 'PAYMENT_REFUND_NOT_FOUND';

  constructor(refundId: string) {
    super(`Payment refund '${refundId}' was not found.`);
  }
}

export class PaymentRefundNotAllowedError extends PaymentDomainError {
  readonly code = 'PAYMENT_REFUND_NOT_ALLOWED';

  constructor(orderId: string, status: string) {
    super(`Payment order '${orderId}' cannot be refunded from status '${status}'.`);
  }
}

export class PaymentRefundAmountExceededError extends PaymentDomainError {
  readonly code = 'PAYMENT_REFUND_AMOUNT_EXCEEDED';

  constructor(requested: number, remaining: number) {
    super(`Requested refund amount ${requested} exceeds remaining refundable amount ${remaining}.`);
  }
}

export class PaymentRefundInsufficientCoinsError extends PaymentDomainError {
  readonly code = 'PAYMENT_REFUND_INSUFFICIENT_COINS';

  constructor(walletBalance: number, requiredClawback: number) {
    super(
      `User wallet balance (${walletBalance}) is less than required coin clawback (${requiredClawback}). Pass allowPartialClawback=true for an audited override.`,
    );
  }
}

export class PaymentRefundSelfNotAllowedError extends PaymentDomainError {
  readonly code = 'PAYMENT_REFUND_SELF_NOT_ALLOWED';

  constructor(adminUserId: string) {
    super(
      `Admin '${adminUserId}' is not permitted to initiate or complete a refund on their own order.`,
    );
  }
}

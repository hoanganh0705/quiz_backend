import { HttpStatus } from '@nestjs/common';
import type { ProblemCodeInfo } from '../problem-code.types';

export const PaymentProblemCodeMapping = {
  PAYMENTS_DISABLED: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    title: 'ServiceUnavailable',
    typeUri: 'https://api.quiz.local/problems/payments-disabled',
  },
  PAYMENT_INVALID_IDEMPOTENCY_KEY: {
    status: HttpStatus.BAD_REQUEST,
    title: 'BadRequest',
    typeUri: 'https://api.quiz.local/problems/payment-invalid-idempotency-key',
  },
  PAYMENT_PRODUCT_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    title: 'NotFound',
    typeUri: 'https://api.quiz.local/problems/payment-product-not-found',
  },
  PAYMENT_PRODUCT_INACTIVE: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/payment-product-inactive',
  },
  PAYMENT_ORDER_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    title: 'NotFound',
    typeUri: 'https://api.quiz.local/problems/payment-order-not-found',
  },
  PAYMENT_ORDER_NOT_CANCELLABLE: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/payment-order-not-cancellable',
  },
  PAYMENT_WALLET_CAP_EXCEEDED: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/payment-wallet-cap-exceeded',
  },
  PAYMENT_TOO_MANY_PENDING_ORDERS: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/payment-too-many-pending-orders',
  },
  PAYMENT_CHECKOUT_IN_PROGRESS: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/payment-checkout-in-progress',
  },
  PAYMENT_INVALID_STATE_TRANSITION: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/payment-invalid-state-transition',
  },
  PAYMENT_CONCURRENT_MODIFICATION: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/payment-concurrent-modification',
  },
  PAYMENT_SIGNATURE_INVALID: {
    status: HttpStatus.UNAUTHORIZED,
    title: 'Unauthorized',
    typeUri: 'https://api.quiz.local/problems/payment-signature-invalid',
  },
  PAYMENT_GATEWAY_UNAVAILABLE: {
    status: HttpStatus.BAD_GATEWAY,
    title: 'BadGateway',
    typeUri: 'https://api.quiz.local/problems/payment-gateway-unavailable',
  },
  PAYMENT_REFUND_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    title: 'NotFound',
    typeUri: 'https://api.quiz.local/problems/payment-refund-not-found',
  },
  PAYMENT_REFUND_NOT_ALLOWED: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/payment-refund-not-allowed',
  },
  PAYMENT_REFUND_AMOUNT_EXCEEDED: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    title: 'UnprocessableEntity',
    typeUri: 'https://api.quiz.local/problems/payment-refund-amount-exceeded',
  },
  PAYMENT_REFUND_INSUFFICIENT_COINS: {
    status: HttpStatus.CONFLICT,
    title: 'Conflict',
    typeUri: 'https://api.quiz.local/problems/payment-refund-insufficient-coins',
  },
  PAYMENT_REFUND_SELF_NOT_ALLOWED: {
    status: HttpStatus.FORBIDDEN,
    title: 'Forbidden',
    typeUri: 'https://api.quiz.local/problems/payment-refund-self-not-allowed',
  },
} as const satisfies Readonly<Record<string, ProblemCodeInfo>>;

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  PAYMENT_ATTEMPT_STATUSES,
  PAYMENT_CHECKOUT_MODES,
  PAYMENT_ORDER_STATUSES,
  PAYMENT_PRODUCT_TYPES,
  PAYMENT_PROVIDERS,
} from '../../domain/types/payment.types';

import type {
  PaymentAttemptStatus,
  PaymentCheckoutMode,
  PaymentOrderStatus,
  PaymentProductType,
  PaymentProvider,
} from '../../domain/types/payment.types';

export class PaymentProductResponseDto {
  @ApiProperty({ format: 'uuid' })
  productId!: string;

  @ApiProperty({ example: 'coin_pack_popular_vnd' })
  sku!: string;

  @ApiProperty({ enum: PAYMENT_PRODUCT_TYPES })
  productType!: PaymentProductType;

  @ApiProperty({ example: 'Popular Coin Pack' })
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  description!: string | null;

  @ApiProperty({ example: 'VND' })
  currency!: string;

  @ApiProperty({ example: 50000 })
  amountMinor!: number;

  @ApiProperty({ type: 'object', additionalProperties: true })
  grantConfig!: Record<string, unknown>;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  sortOrder!: number;
}

export class QrPaymentDetailsResponseDto {
  @ApiProperty()
  qrCode!: string;

  @ApiProperty({ example: '970422' })
  bin!: string;

  @ApiProperty()
  accountNumber!: string;

  @ApiProperty()
  accountName!: string;

  @ApiProperty({ example: 50000 })
  amountMinor!: number;

  @ApiProperty({ example: 'VND' })
  currency!: string;

  @ApiProperty({ example: 'QH 100001' })
  transferContent!: string;
}

export class PaymentOrderSummaryResponseDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty({ format: 'uuid' })
  productId!: string;

  @ApiProperty({ example: 'coin_pack_popular_vnd' })
  productSku!: string;

  @ApiProperty({ example: 'Popular Coin Pack' })
  productName!: string;

  @ApiProperty({ enum: PAYMENT_PRODUCT_TYPES })
  orderType!: PaymentProductType;

  @ApiProperty({ enum: PAYMENT_ORDER_STATUSES })
  status!: PaymentOrderStatus;

  @ApiProperty({ example: 'VND' })
  currency!: string;

  @ApiProperty({ example: 50000 })
  amountMinor!: number;

  @ApiProperty({ example: 0 })
  refundedAmountMinor!: number;

  @ApiProperty({ type: 'object', additionalProperties: true })
  grantConfig!: Record<string, unknown>;

  @ApiPropertyOptional({ nullable: true })
  fulfillmentRef!: string | null;

  @ApiPropertyOptional({ nullable: true })
  failureReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  paidAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  fulfilledAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  cancelledAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  expiredAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class PaymentAttemptCheckoutResponseDto {
  @ApiProperty({ format: 'uuid' })
  attemptId!: string;

  @ApiProperty({ enum: PAYMENT_PROVIDERS })
  provider!: PaymentProvider;

  @ApiPropertyOptional({ nullable: true })
  providerOrderCode!: number | null;

  @ApiProperty({ enum: PAYMENT_CHECKOUT_MODES })
  checkoutMode!: PaymentCheckoutMode;

  @ApiPropertyOptional({ nullable: true })
  checkoutUrl!: string | null;

  @ApiPropertyOptional({ type: () => QrPaymentDetailsResponseDto, nullable: true })
  qrPayment!: QrPaymentDetailsResponseDto | null;

  @ApiProperty({ enum: PAYMENT_ATTEMPT_STATUSES })
  status!: PaymentAttemptStatus;

  @ApiProperty()
  expiresAt!: string;
}

export class PaymentOrderDetailResponseDto extends PaymentOrderSummaryResponseDto {
  @ApiPropertyOptional({ type: () => PaymentAttemptCheckoutResponseDto, nullable: true })
  checkout!: PaymentAttemptCheckoutResponseDto | null;
}

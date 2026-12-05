import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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

  @ApiProperty({ enum: ['coin_pack', 'subscription_pass'] })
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

  @ApiProperty({ enum: ['coin_pack', 'subscription_pass'] })
  orderType!: PaymentProductType;

  @ApiProperty({
    enum: [
      'pending',
      'paid',
      'fulfilled',
      'fulfillment_failed',
      'partially_refunded',
      'refunded',
      'cancelled',
      'expired',
      'failed',
      'requires_review',
    ],
  })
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

  @ApiProperty({ enum: ['payos', 'stripe', 'paddle', 'fake'] })
  provider!: PaymentProvider;

  @ApiPropertyOptional({ nullable: true })
  providerOrderCode!: number | null;

  @ApiProperty({ enum: ['qr_inline', 'redirect'] })
  checkoutMode!: PaymentCheckoutMode;

  @ApiPropertyOptional({ nullable: true })
  checkoutUrl!: string | null;

  @ApiPropertyOptional({ type: () => QrPaymentDetailsResponseDto, nullable: true })
  qrPayment!: QrPaymentDetailsResponseDto | null;

  @ApiProperty({
    enum: [
      'initiated',
      'pending',
      'succeeded',
      'late_succeeded',
      'failed',
      'cancelled',
      'expired',
      'amount_mismatch',
    ],
  })
  status!: PaymentAttemptStatus;

  @ApiProperty()
  expiresAt!: string;
}

export class PaymentOrderDetailResponseDto extends PaymentOrderSummaryResponseDto {
  @ApiPropertyOptional({ type: () => PaymentAttemptCheckoutResponseDto, nullable: true })
  checkout!: PaymentAttemptCheckoutResponseDto | null;
}

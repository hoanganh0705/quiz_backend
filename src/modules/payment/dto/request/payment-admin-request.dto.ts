import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type {
  PaymentOrderStatus,
  PaymentProductType,
  PaymentRefundMethod,
} from '../../domain/types/payment.types';

export class AdminListPaymentOrdersQueryDto {
  @ApiPropertyOptional({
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
  @IsOptional()
  @IsIn([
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
  ])
  status?: PaymentOrderStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({ example: 100001 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  providerOrderCode?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class AdminCreateRefundDto {
  @ApiProperty({ example: 50000, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiProperty({ example: 'Customer requested cancellation before spending coins' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({
    enum: ['manual_bank_transfer', 'provider_api', 'coin_credit'],
    default: 'manual_bank_transfer',
  })
  @IsOptional()
  @IsIn(['manual_bank_transfer', 'provider_api', 'coin_credit'])
  refundMethod?: PaymentRefundMethod;

  @ApiPropertyOptional({
    default: false,
    description:
      'Audited override: if user already spent coins, claw back available balance down to 0 and record deficit.',
  })
  @IsOptional()
  @IsBoolean()
  allowPartialClawback?: boolean;
}

export class AdminCompleteRefundDto {
  @ApiProperty({ example: 'VCB-FT26338000123' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  externalReference!: string;
}

export class AdminUpsertPaymentProductDto {
  @ApiProperty({ example: 'coin_pack_holiday_vnd' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  sku!: string;

  @ApiProperty({ enum: ['coin_pack', 'subscription_pass'] })
  @IsIn(['coin_pack', 'subscription_pass'])
  productType!: PaymentProductType;

  @ApiProperty({ example: 'Holiday Coin Pack' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiProperty({ example: 'VND' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(3)
  currency!: string;

  @ApiProperty({ example: 99000, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiProperty({ example: { coinAmount: 3000, bonusCoins: 500 } })
  @IsObject()
  grantConfig!: Record<string, unknown>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;
}

export class AdminUpdatePaymentProductDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  grantConfig?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;
}

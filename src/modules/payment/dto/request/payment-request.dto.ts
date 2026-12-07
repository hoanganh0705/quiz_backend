import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { PAYMENT_ORDER_STATUSES, PAYMENT_PRODUCT_TYPES } from '../../domain/types/payment.types';

import type { PaymentOrderStatus, PaymentProductType } from '../../domain/types/payment.types';

export class ListPaymentProductsQueryDto {
  @ApiPropertyOptional({ example: 'VND' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional({ enum: PAYMENT_PRODUCT_TYPES })
  @IsOptional()
  @IsIn(PAYMENT_PRODUCT_TYPES)
  type?: PaymentProductType;
}

export class CreatePaymentOrderDto {
  @ApiProperty({ example: 'coin_pack_popular_vnd' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  productSku!: string;
}

export class CancelPaymentOrderDto {
  @ApiPropertyOptional({ example: 'Changed my mind' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class ListPaymentOrdersQueryDto {
  @ApiPropertyOptional({ enum: PAYMENT_ORDER_STATUSES })
  @IsOptional()
  @IsIn(PAYMENT_ORDER_STATUSES)
  status?: PaymentOrderStatus;

  @ApiPropertyOptional({ description: 'Opaque cursor from previous page' })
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

export class SimulatePaymentWebhookDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  orderId!: string;

  @ApiPropertyOptional({ enum: ['paid', 'amount_mismatch', 'probe'], default: 'paid' })
  @IsOptional()
  @IsIn(['paid', 'amount_mismatch', 'probe'])
  scenario?: 'paid' | 'amount_mismatch' | 'probe';
}

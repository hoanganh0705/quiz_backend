import { ApiProperty } from '@nestjs/swagger';

import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { COIN_ECONOMY_LIMITS } from '../../coin.constants';

export class CoinAdminAdjustRequestDto {
  @ApiProperty({ format: 'uuid', description: 'User whose balance is being adjusted.' })
  @IsUUID()
  userId!: string;

  @ApiProperty({
    description:
      'Signed coin amount. Positive = grant, negative = clawback. Bounded to ±WALLET_BALANCE_MAX (mirrors user_wallets.balance cap).',
    minimum: -COIN_ECONOMY_LIMITS.WALLET_BALANCE_MAX,
    maximum: COIN_ECONOMY_LIMITS.WALLET_BALANCE_MAX,
  })
  @IsInt()
  @Min(-COIN_ECONOMY_LIMITS.WALLET_BALANCE_MAX)
  @Max(COIN_ECONOMY_LIMITS.WALLET_BALANCE_MAX)
  amount!: number;

  @ApiProperty({
    description:
      'REQUIRED: human-readable justification. Persisted to ledger.metadata.reason. Surfaces in the admin audit UI.',
    maxLength: 500,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  @ApiProperty({
    format: 'uuid',
    required: false,
    description:
      'Caller-supplied idempotency key. Defaults to a UUID minted by the service if omitted. Re-submitting the same key returns the same ledger row.',
  })
  @IsOptional()
  @IsUUID()
  idempotencyKey?: string;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import type {
  PlanTier,
  UserVipDetails,
  VipEntitlementRow,
  VipEntitlementStatus,
} from '../../domain/types/vip.types';

export class VipLimitsResponseDto {
  @ApiProperty({ description: 'Maximum player capacity when hosting live battles', example: 30 })
  maxLiveRoomPlayers!: number;

  @ApiPropertyOptional({
    description: 'Maximum bookmark collections allowed (null = unlimited)',
    nullable: true,
    example: 3,
  })
  maxBookmarkCollections!: number | null;

  @ApiPropertyOptional({
    description: 'Attempt history lookback window in days (null = unlimited)',
    nullable: true,
    example: 30,
  })
  attemptHistoryWindowDays!: number | null;

  @ApiProperty({
    description: 'Whether Practice Missed Questions drills are unlocked',
    example: false,
  })
  canPracticeMissedQuestions!: boolean;
}

export class VipGrantResponseDto {
  @ApiProperty({ format: 'uuid' })
  entitlementId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  paymentOrderId!: string | null;

  @ApiProperty({ example: 30 })
  durationDays!: number;

  @ApiProperty({ format: 'date-time' })
  startsAt!: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ enum: ['active', 'revoked'] })
  status!: VipEntitlementStatus;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  revokedAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class VipStatusResponseDto {
  @ApiProperty({ enum: ['free', 'vip'] })
  tier!: PlanTier;

  @ApiProperty({ example: true })
  isVip!: boolean;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  vipExpiresAt!: string | null;

  @ApiProperty({ example: 30 })
  daysRemaining!: number;

  @ApiProperty({ type: VipLimitsResponseDto })
  limits!: VipLimitsResponseDto;

  @ApiProperty({ type: [VipGrantResponseDto] })
  grants!: VipGrantResponseDto[];

  static fromDomain(details: UserVipDetails): VipStatusResponseDto {
    const dto = new VipStatusResponseDto();
    dto.tier = details.tier;
    dto.isVip = details.isVip;
    dto.vipExpiresAt = details.vipExpiresAt;
    dto.daysRemaining = details.daysRemaining;
    dto.limits = {
      maxLiveRoomPlayers: details.limits.maxLiveRoomPlayers,
      maxBookmarkCollections: details.limits.maxBookmarkCollections,
      attemptHistoryWindowDays: details.limits.attemptHistoryWindowDays,
      canPracticeMissedQuestions: details.limits.canPracticeMissedQuestions,
    };
    dto.grants = details.grants.map((grant: VipEntitlementRow) => ({
      entitlementId: grant.entitlementId,
      paymentOrderId: grant.paymentOrderId,
      durationDays: grant.durationDays,
      startsAt: grant.startsAt,
      expiresAt: grant.expiresAt,
      status: grant.status,
      revokedAt: grant.revokedAt,
      createdAt: grant.createdAt,
    }));
    return dto;
  }
}

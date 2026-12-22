export type PlanTier = 'free' | 'vip';

export type VipEntitlementStatus = 'active' | 'revoked';

export interface PlanLimits {
  readonly maxLiveRoomPlayers: number;
  readonly maxBookmarkCollections: number | null;
  readonly attemptHistoryWindowDays: number | null;
  readonly canPracticeMissedQuestions: boolean;
}

export interface VipEntitlementRow {
  readonly entitlementId: string;
  readonly userId: string;
  readonly paymentOrderId: string | null;
  readonly durationDays: number;
  readonly startsAt: string;
  readonly expiresAt: string;
  readonly status: VipEntitlementStatus;
  readonly revokedAt: string | null;
  readonly revokedByRefundId: string | null;
  readonly createdAt: string;
}

export interface UserEntitlement {
  readonly tier: PlanTier;
  readonly isVip: boolean;
  readonly vipExpiresAt: string | null;
  readonly daysRemaining: number;
  readonly limits: PlanLimits;
}

export interface UserVipDetails extends UserEntitlement {
  readonly grants: readonly VipEntitlementRow[];
}

import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core';

import type * as schema from '@/core/database/schema';

import type { VipEntitlementRow } from '../types/vip.types';

export const VIP_REPOSITORY_PORT = Symbol('VIP_REPOSITORY_PORT');

export type VipTx = PgTransaction<
  PgQueryResultHKT,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

export interface GrantVipInTxParams {
  readonly userId: string;
  readonly paymentOrderId: string | null;
  readonly durationDays: number;
  readonly now: Date;
}

export interface RevokeVipByOrderResult {
  readonly revoked: boolean;
  readonly entitlementId: string | null;
  readonly userId: string | null;
  readonly newVipExpiresAt: string | null;
}

export interface VipRepositoryPort {
  grantInTx(tx: VipTx, params: GrantVipInTxParams): Promise<VipEntitlementRow>;

  revokeByOrderIdInTx(
    tx: VipTx,
    params: { readonly paymentOrderId: string; readonly refundId: string; readonly now: Date },
  ): Promise<RevokeVipByOrderResult>;

  findUserVipExpiry(userId: string): Promise<string | null>;

  listUserEntitlements(userId: string, limit: number): Promise<VipEntitlementRow[]>;
}

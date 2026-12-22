import { Inject, Injectable } from '@nestjs/common';

import { and, desc, eq, gt, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { users, vipEntitlements } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import { MS_PER_DAY } from '../../vip.constants';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  GrantVipInTxParams,
  RevokeVipByOrderResult,
  VipRepositoryPort,
  VipTx,
} from '../../domain/ports/vip-repository.port';
import type { VipEntitlementRow } from '../../domain/types/vip.types';

const toRow = (raw: typeof vipEntitlements.$inferSelect): VipEntitlementRow => ({
  entitlementId: raw.entitlementId,
  userId: raw.userId,
  paymentOrderId: raw.paymentOrderId ?? null,
  durationDays: raw.durationDays,
  startsAt: raw.startsAt,
  expiresAt: raw.expiresAt,
  status: raw.status,
  revokedAt: raw.revokedAt ?? null,
  revokedByRefundId: raw.revokedByRefundId ?? null,
  createdAt: raw.createdAt,
});

@Injectable()
export class VipRepository implements VipRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async grantInTx(tx: VipTx, params: GrantVipInTxParams): Promise<VipEntitlementRow> {
    if (params.paymentOrderId) {
      const [existing] = await tx
        .select()
        .from(vipEntitlements)
        .where(eq(vipEntitlements.paymentOrderId, params.paymentOrderId))
        .limit(1);
      if (existing) {
        return toRow(existing);
      }
    }

    const [userRow] = await tx
      .select({
        userId: users.userId,
        vipExpiresAt: users.vipExpiresAt,
      })
      .from(users)
      .where(and(eq(users.userId, params.userId), notDeleted(users.deletedAt)))
      .for('update')
      .limit(1);

    if (!userRow) {
      throw new Error('Cannot grant VIP entitlement: user account not found');
    }

    const nowMs = params.now.getTime();
    const currentExpiryMs = userRow.vipExpiresAt ? Date.parse(userRow.vipExpiresAt) : Number.NaN;
    const baseMs =
      Number.isFinite(currentExpiryMs) && currentExpiryMs > nowMs ? currentExpiryMs : nowMs;
    const startsAtIso = new Date(baseMs).toISOString();
    const expiresAtIso = new Date(baseMs + params.durationDays * MS_PER_DAY).toISOString();

    const [inserted] = await tx
      .insert(vipEntitlements)
      .values({
        userId: params.userId,
        paymentOrderId: params.paymentOrderId,
        durationDays: params.durationDays,
        startsAt: startsAtIso,
        expiresAt: expiresAtIso,
        status: 'active',
      })
      .returning();

    await tx
      .update(users)
      .set({
        vipExpiresAt: expiresAtIso,
        updatedAt: params.now.toISOString(),
      })
      .where(eq(users.userId, params.userId));

    return toRow(inserted);
  }

  async revokeByOrderIdInTx(
    tx: VipTx,
    params: { readonly paymentOrderId: string; readonly refundId: string; readonly now: Date },
  ): Promise<RevokeVipByOrderResult> {
    const [existing] = await tx
      .select()
      .from(vipEntitlements)
      .where(eq(vipEntitlements.paymentOrderId, params.paymentOrderId))
      .for('update')
      .limit(1);

    if (!existing || existing.status === 'revoked') {
      return {
        revoked: false,
        entitlementId: existing?.entitlementId ?? null,
        userId: existing?.userId ?? null,
        newVipExpiresAt: null,
      };
    }

    await tx
      .select({ userId: users.userId })
      .from(users)
      .where(eq(users.userId, existing.userId))
      .for('update')
      .limit(1);

    const nowIso = params.now.toISOString();

    await tx
      .update(vipEntitlements)
      .set({
        status: 'revoked',
        revokedAt: nowIso,
        revokedByRefundId: params.refundId,
      })
      .where(eq(vipEntitlements.entitlementId, existing.entitlementId));

    const [remaining] = await tx
      .select({
        maxExpiresAt: sql<string | null>`MAX(${vipEntitlements.expiresAt})`,
      })
      .from(vipEntitlements)
      .where(
        and(
          eq(vipEntitlements.userId, existing.userId),
          eq(vipEntitlements.status, 'active'),
          gt(vipEntitlements.expiresAt, nowIso),
        ),
      );

    const newVipExpiresAt = remaining?.maxExpiresAt ?? null;

    await tx
      .update(users)
      .set({
        vipExpiresAt: newVipExpiresAt,
        updatedAt: nowIso,
      })
      .where(eq(users.userId, existing.userId));

    return {
      revoked: true,
      entitlementId: existing.entitlementId,
      userId: existing.userId,
      newVipExpiresAt,
    };
  }

  async findUserVipExpiry(userId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ vipExpiresAt: users.vipExpiresAt })
      .from(users)
      .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
      .limit(1);
    return row?.vipExpiresAt ?? null;
  }

  async listUserEntitlements(userId: string, limit: number): Promise<VipEntitlementRow[]> {
    const rows = await this.db
      .select()
      .from(vipEntitlements)
      .where(eq(vipEntitlements.userId, userId))
      .orderBy(desc(vipEntitlements.createdAt))
      .limit(limit);
    return rows.map(toRow);
  }
}

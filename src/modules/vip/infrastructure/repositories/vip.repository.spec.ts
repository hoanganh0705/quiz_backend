import { VipRepository } from './vip.repository';
import { MS_PER_DAY } from '../../vip.constants';

import type { DrizzleDB } from '@/core/database/database.module';
import type { VipTx } from '../../domain/ports/vip-repository.port';

/**
 * Minimal Drizzle transaction fake that queues sequential `select`, `insert`,
 * and `update` outcomes while recording written payloads for assertions.
 */
function makeFakeTx(opts: {
  selectQueue?: unknown[][];
  insertReturning?: unknown[];
}) {
  const selectQueue = [...(opts.selectQueue ?? [])];
  const insertedValues: unknown[] = [];
  const updatedSets: unknown[] = [];

  const makeSelectChain = (rows: unknown[]) => {
    const chain = {
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      for: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue(rows),
      then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) =>
        Promise.resolve(rows).then(resolve, reject),
    };
    return chain;
  };

  const tx = {
    select: jest.fn(() => makeSelectChain(selectQueue.shift() ?? [])),
    insert: jest.fn(() => ({
      values: jest.fn((val: unknown) => {
        insertedValues.push(val);
        return {
          returning: jest.fn().mockResolvedValue(opts.insertReturning ?? [val]),
        };
      }),
    })),
    update: jest.fn(() => ({
      set: jest.fn((val: unknown) => {
        updatedSets.push(val);
        return {
          where: jest.fn().mockResolvedValue(undefined),
        };
      }),
    })),
  };

  return { tx: tx as unknown as VipTx, raw: tx, insertedValues, updatedSets };
}

describe('VipRepository (Priority 3 — Transactional Entitlement & Stacking)', () => {
  const repo = new VipRepository({} as DrizzleDB);
  const now = new Date('2026-06-01T00:00:00.000Z');

  describe('grantInTx', () => {
    it('returns existing entitlement idempotently when paymentOrderId was already granted', async () => {
      const existing = {
        entitlementId: 'ent-existing',
        userId: 'user-1',
        paymentOrderId: 'ord-dup',
        durationDays: 30,
        startsAt: '2026-06-01T00:00:00.000Z',
        expiresAt: '2026-07-01T00:00:00.000Z',
        status: 'active' as const,
        revokedAt: null,
        revokedByRefundId: null,
        createdAt: '2026-06-01T00:00:00.000Z',
      };
      const { tx, raw } = makeFakeTx({ selectQueue: [[existing]] });

      const result = await repo.grantInTx(tx, {
        userId: 'user-1',
        paymentOrderId: 'ord-dup',
        durationDays: 30,
        now,
      });

      expect(result.entitlementId).toBe('ent-existing');
      expect(raw.insert).not.toHaveBeenCalled();
      expect(raw.update).not.toHaveBeenCalled();
    });

    it('starts from now when user has no active VIP or expired VIP', async () => {
      const expectedExpires = new Date(now.getTime() + 30 * MS_PER_DAY).toISOString();
      const insertedRow = {
        entitlementId: 'ent-1',
        userId: 'user-1',
        paymentOrderId: 'ord-1',
        durationDays: 30,
        startsAt: now.toISOString(),
        expiresAt: expectedExpires,
        status: 'active' as const,
        revokedAt: null,
        revokedByRefundId: null,
        createdAt: now.toISOString(),
      };
      const { tx, insertedValues, updatedSets } = makeFakeTx({
        selectQueue: [
          [], // no existing entitlement for ord-1
          [{ userId: 'user-1', vipExpiresAt: '2026-05-01T00:00:00.000Z' }], // expired VIP
        ],
        insertReturning: [insertedRow],
      });

      const result = await repo.grantInTx(tx, {
        userId: 'user-1',
        paymentOrderId: 'ord-1',
        durationDays: 30,
        now,
      });

      expect(insertedValues[0]).toEqual(
        expect.objectContaining({
          startsAt: now.toISOString(),
          expiresAt: expectedExpires,
          durationDays: 30,
          status: 'active',
        }),
      );
      expect(updatedSets[0]).toEqual(
        expect.objectContaining({
          vipExpiresAt: expectedExpires,
        }),
      );
      expect(result.expiresAt).toBe(expectedExpires);
    });

    it('stacks duration onto existing future vipExpiresAt instead of truncating remaining time', async () => {
      const existingExpiry = '2026-06-15T00:00:00.000Z';
      const expectedStacked = new Date(
        Date.parse(existingExpiry) + 30 * MS_PER_DAY,
      ).toISOString();
      const insertedRow = {
        entitlementId: 'ent-2',
        userId: 'user-1',
        paymentOrderId: 'ord-2',
        durationDays: 30,
        startsAt: existingExpiry,
        expiresAt: expectedStacked,
        status: 'active' as const,
        revokedAt: null,
        revokedByRefundId: null,
        createdAt: now.toISOString(),
      };
      const { tx, insertedValues, updatedSets } = makeFakeTx({
        selectQueue: [
          [],
          [{ userId: 'user-1', vipExpiresAt: existingExpiry }],
        ],
        insertReturning: [insertedRow],
      });

      await repo.grantInTx(tx, {
        userId: 'user-1',
        paymentOrderId: 'ord-2',
        durationDays: 30,
        now,
      });

      expect(insertedValues[0]).toEqual(
        expect.objectContaining({
          startsAt: existingExpiry,
          expiresAt: expectedStacked,
        }),
      );
      expect(updatedSets[0]).toEqual(
        expect.objectContaining({
          vipExpiresAt: expectedStacked,
        }),
      );
    });

    it('throws when the target user account is missing or soft-deleted', async () => {
      const { tx } = makeFakeTx({ selectQueue: [[], []] });

      await expect(
        repo.grantInTx(tx, {
          userId: 'deleted-user',
          paymentOrderId: 'ord-3',
          durationDays: 30,
          now,
        }),
      ).rejects.toThrow(/user account not found/i);
    });
  });

  describe('revokeByOrderIdInTx', () => {
    it('returns revoked:false without modifying users when entitlement is missing or already revoked', async () => {
      const missing = makeFakeTx({ selectQueue: [[]] });
      await expect(
        repo.revokeByOrderIdInTx(missing.tx, {
          paymentOrderId: 'ord-missing',
          refundId: 'ref-1',
          now,
        }),
      ).resolves.toEqual({
        revoked: false,
        entitlementId: null,
        userId: null,
        newVipExpiresAt: null,
      });
      expect(missing.raw.update).not.toHaveBeenCalled();

      const alreadyRevoked = makeFakeTx({
        selectQueue: [
          [
            {
              entitlementId: 'ent-1',
              userId: 'user-1',
              status: 'revoked',
            },
          ],
        ],
      });
      await expect(
        repo.revokeByOrderIdInTx(alreadyRevoked.tx, {
          paymentOrderId: 'ord-revoked',
          refundId: 'ref-2',
          now,
        }),
      ).resolves.toEqual({
        revoked: false,
        entitlementId: 'ent-1',
        userId: 'user-1',
        newVipExpiresAt: null,
      });
      expect(alreadyRevoked.raw.update).not.toHaveBeenCalled();
    });

    it('revokes entitlement and recalculates users.vipExpiresAt from remaining active future grants', async () => {
      const remainingExpiry = '2026-07-01T00:00:00.000Z';
      const { tx, updatedSets } = makeFakeTx({
        selectQueue: [
          [{ entitlementId: 'ent-2', userId: 'user-1', status: 'active' }],
          [{ userId: 'user-1' }], // user row FOR UPDATE
          [{ maxExpiresAt: remainingExpiry }], // remaining active future grant
        ],
      });

      const result = await repo.revokeByOrderIdInTx(tx, {
        paymentOrderId: 'ord-2',
        refundId: 'ref-2',
        now,
      });

      expect(updatedSets[0]).toEqual({
        status: 'revoked',
        revokedAt: now.toISOString(),
        revokedByRefundId: 'ref-2',
      });
      expect(updatedSets[1]).toEqual({
        vipExpiresAt: remainingExpiry,
        updatedAt: now.toISOString(),
      });
      expect(result).toEqual({
        revoked: true,
        entitlementId: 'ent-2',
        userId: 'user-1',
        newVipExpiresAt: remainingExpiry,
      });
    });

    it('clears users.vipExpiresAt to null when no other active future VIP grant remains', async () => {
      const { tx, updatedSets } = makeFakeTx({
        selectQueue: [
          [{ entitlementId: 'ent-1', userId: 'user-1', status: 'active' }],
          [{ userId: 'user-1' }],
          [{ maxExpiresAt: null }],
        ],
      });

      const result = await repo.revokeByOrderIdInTx(tx, {
        paymentOrderId: 'ord-1',
        refundId: 'ref-1',
        now,
      });

      expect(updatedSets[1]).toEqual({
        vipExpiresAt: null,
        updatedAt: now.toISOString(),
      });
      expect(result.newVipExpiresAt).toBeNull();
    });
  });
});

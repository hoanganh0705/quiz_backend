import { Inject, Injectable } from '@nestjs/common';

import { and, eq, gt, sql } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { idempotencyKeys } from '@/core/database/schema';

import type { DrizzleDB } from '@/core/database/database.module';

export const IDEMPOTENCY_SERVICE = Symbol('IDEMPOTENCY_SERVICE');

export interface IdempotencyResult<T> {
  isNew: boolean;
  response: T | null;
}

const IDEMPOTENCY_TTL_HOURS = 24;

function buildScopedIdempotencyKey(userId: string, operation: string, key: string): string {
  return `${userId}:${operation}:${key}`;
}

@Injectable()
export class IdempotencyService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @InjectPinoLogger(IdempotencyService.name)
    private readonly logger: PinoLogger,
  ) {}

  async checkAndSet<T>(
    key: string,
    userId: string,
    operation: string,
    computeResponse: () => Promise<T>,
  ): Promise<IdempotencyResult<T>> {
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_HOURS * 60 * 60 * 1000).toISOString();
    const scopedKey = buildScopedIdempotencyKey(userId, operation, key);

    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${scopedKey}, 0))`);

      const [existing] = await tx
        .select({ response: idempotencyKeys.response })
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.key, scopedKey),
            eq(idempotencyKeys.userId, userId),
            eq(idempotencyKeys.operation, operation),
            gt(idempotencyKeys.expiresAt, nowIso),
          ),
        )
        .limit(1);

      if (existing) {
        this.logger.debug({ event: 'idempotency_key_hit', key, operation });
        return { isNew: false, response: existing.response as T };
      }

      const response = await computeResponse();

      await tx
        .insert(idempotencyKeys)
        .values({
          key: scopedKey,
          userId,
          operation,
          response,
          createdAt: nowIso,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: idempotencyKeys.key,
          set: {
            response,
            createdAt: nowIso,
            expiresAt,
          },
        });

      this.logger.debug({ event: 'idempotency_key_set', key, operation });
      return { isNew: true, response };
    });
  }

  async deleteExpired(): Promise<number> {
    const nowIso = new Date().toISOString();
    const result = await this.db
      .delete(idempotencyKeys)
      .where(sql`${idempotencyKeys.expiresAt} < ${nowIso}`);

    return result.rowCount ?? 0;
  }
}

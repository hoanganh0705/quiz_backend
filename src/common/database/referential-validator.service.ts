/**
 * Centralized referential existence checker.
 *
 * The polymorphic columns used across the schema
 * (`coin_transactions.reference_type` + `reference_id`,
 * `quiz_attempts.context_ref_id`) point to a closed set of
 * aggregates that live in other modules. Without an explicit
 * application-side check, the only validation is the database FK
 * constraint, which surfaces as a generic 23503 error and only at
 * insert time. This service runs the existence check in the
 * application layer so:
 *
 *   1. Callers get a typed domain error instead of a DB constraint
 *      failure.
 *   2. Hot paths (coins earned from attempts, daily challenges,
 *      badges) can cache the existence verdict in Redis to avoid a
 *      round-trip on every ledger row.
 *
 * The cache is best-effort: a Redis outage degrades to the same
 * synchronous DB lookup, never a write that bypasses validation.
 *
 * Cache key shape: `ref:v1:{kind}:{id}` with a positive TTL for
 * hits (`CACHE_TTL_MS`) and a shorter TTL for misses
 * (`MISS_TTL_MS`). The negative cache protects against a stampede
 * of lookups for a non-existent referent (which can happen when
 * upstream callers retry with a bad id).
 */
import { Inject, Injectable, Optional } from '@nestjs/common';

import { and, eq, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import * as schema from '@/core/database/schema';

import {
  ReferencedEntityNotFoundError,
  type ReferencedEntity,
} from '@/common/database/references.types';
import { notDeleted } from '@/common/database/soft-delete.helper';
import { TransactionalContext } from '@/common/interceptors/transactional-context';
import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';

import type { DrizzleDB } from '@/core/database/database.module';

const CACHE_TTL_MS = 60_000;
const MISS_TTL_MS = 5_000;

@Injectable()
export class ReferentialValidatorService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(CACHE_PROVIDER) private readonly cache: CacheProvider,
    @Optional() private readonly transactionalContext?: TransactionalContext,
  ) {}

  async assertExists(entity: ReferencedEntity, tx?: DrizzleDB): Promise<void> {
    const exists = await this.exists(entity, tx);
    if (!exists) {
      throw new ReferencedEntityNotFoundError(entity);
    }
  }

  async exists(entity: ReferencedEntity, tx?: DrizzleDB): Promise<boolean> {
    const activeTx = tx ?? (this.transactionalContext?.getDbClient() as DrizzleDB | null) ?? null;
    const key = cacheKeyFor(entity);

    // Positive cache hits are safe even inside a transaction; misses must still
    // query `activeTx` so uncommitted rows created in the current transaction are visible.
    try {
      const cached = await this.cache.get(key);
      if (cached === '1') return true;
      if (cached === '0' && activeTx === null) return false;
    } catch {
      // Redis hiccup → fall through to DB lookup.
    }

    const found = await this.checkDatabase(entity, activeTx ?? this.db);
    // Avoid caching uncommitted transaction results (or negative results inside a tx).
    if (activeTx === null) {
      try {
        await this.cache.set(key, found ? '1' : '0', found ? CACHE_TTL_MS : MISS_TTL_MS);
      } catch {
        // Cache failure is non-fatal; verdict already known.
      }
    }
    return found;
  }

  /**
   * Invalidate a cached verdict (e.g. when an admin deletes a row
   * the next existence check should re-query). Errors are
   * swallowed: a stale cache entry expires within CACHE_TTL_MS.
   */
  async invalidate(entity: ReferencedEntity): Promise<void> {
    const key = cacheKeyFor(entity);
    try {
      await this.cache.del(key);
    } catch {
      // Cache failure is non-fatal; entry will expire on TTL.
    }
  }

  private async checkDatabase(entity: ReferencedEntity, executor: DrizzleDB): Promise<boolean> {
    switch (entity.kind) {
      case 'attempt': {
        const result = await executor
          .select({ exists: sql<number>`1` })
          .from(schema.quizAttempts)
          .where(eq(schema.quizAttempts.attemptId, entity.id))
          .limit(1);
        return result.length > 0;
      }
      case 'daily_challenge': {
        const challengeResult = await executor
          .select({ exists: sql<number>`1` })
          .from(schema.dailyChallenge)
          .where(eq(schema.dailyChallenge.challengeId, entity.id))
          .limit(1);
        if (challengeResult.length > 0) return true;

        const attemptResult = await executor
          .select({ exists: sql<number>`1` })
          .from(schema.dailyChallengeAttempt)
          .where(eq(schema.dailyChallengeAttempt.attemptId, entity.id))
          .limit(1);
        return attemptResult.length > 0;
      }
      case 'streak':
        // Streak "references" are milestone day numbers (e.g. "7"),
        // not foreign keys. Validate as a non-negative integer.
        return isPositiveIntString(entity.id);
      case 'badge': {
        if ((schema.badgeType.enumValues as readonly string[]).includes(entity.id)) {
          return true;
        }
        const result = await executor
          .select({ exists: sql<number>`1` })
          .from(schema.userBadges)
          .where(eq(schema.userBadges.userBadgeId, entity.id))
          .limit(1);
        return result.length > 0;
      }
      case 'flair': {
        const result = await executor
          .select({ exists: sql<number>`1` })
          .from(schema.userBadges)
          .where(eq(schema.userBadges.userBadgeId, entity.id))
          .limit(1);
        return result.length > 0;
      }
      case 'tournament': {
        const result = await executor
          .select({ exists: sql<number>`1` })
          .from(schema.tournaments)
          .where(eq(schema.tournaments.tournamentId, entity.id))
          .limit(1);
        return result.length > 0;
      }
      case 'tip':
      case 'admin':
        return this.checkUser(entity.id, executor);
      case 'suppress': {
        const result = await executor
          .select({ exists: sql<number>`1` })
          .from(schema.quizzes)
          .where(eq(schema.quizzes.quizId, entity.id))
          .limit(1);
        return result.length > 0;
      }
    }
  }

  private async checkUser(userId: string, executor: DrizzleDB): Promise<boolean> {
    const result = await executor
      .select({ exists: sql<number>`1` })
      .from(schema.users)
      .where(and(eq(schema.users.userId, userId), notDeleted(schema.users.deletedAt)))
      .limit(1);
    return result.length > 0;
  }
}

function cacheKeyFor(entity: ReferencedEntity): string {
  return `ref:v1:${entity.kind}:${entity.id}`;
}

function isPositiveIntString(value: string): boolean {
  if (!/^[0-9]+$/.test(value)) return false;
  return Number(value) > 0;
}

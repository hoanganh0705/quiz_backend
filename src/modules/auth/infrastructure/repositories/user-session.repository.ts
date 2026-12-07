import { Inject, Injectable, InternalServerErrorException } from '@nestjs/common';

import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { userSessions } from '@/core/database/schema';

import { ID_GENERATOR, type IdGeneratorPort } from '@/common/utils/id-generator';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  CreateSessionWithActiveLimitResult,
  RevokedSessionRef,
  RotateSessionResult,
  SessionRecord,
  SessionRepositoryPort,
} from '@/modules/auth/domain/ports/session-repository.port';

export type { SessionRecord };

const SESSION_LOOKUP_COLUMNS = {
  sessionId: userSessions.sessionId,
  jti: userSessions.jti,
  userId: userSessions.userId,
  refreshTokenHash: userSessions.refreshTokenHash,
  ipAddress: userSessions.ipAddress,
  deviceBrowser: userSessions.deviceBrowser,
  deviceOs: userSessions.deviceOs,
  deviceType: userSessions.deviceType,
  rememberMe: userSessions.rememberMe,
  lastUsedAt: userSessions.lastUsedAt,
  revokedAt: userSessions.revokedAt,
  expiresAt: userSessions.expiresAt,
  createdAt: userSessions.createdAt,
};

@Injectable()
export class UserSessionRepository implements SessionRepositoryPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGeneratorPort,
  ) {}

  async createSessionWithActiveLimit(
    data: {
      jti: string;
      userId: string;
      refreshTokenHash: string;
      ipAddress: string | null;
      deviceBrowser: string | null;
      deviceOs: string | null;
      deviceType: string;
      rememberMe: boolean;
      expiresAt: string;
    },
    nowIso: string,
    maxActiveSessionsPerUser: number,
    explicitSessionId?: string,
  ): Promise<CreateSessionWithActiveLimitResult> {
    if (!Number.isInteger(maxActiveSessionsPerUser) || maxActiveSessionsPerUser <= 0) {
      throw new InternalServerErrorException('Invalid max active sessions configuration');
    }

    let createdSessionId = '';
    let evictedSessions: RevokedSessionRef[] = [];

    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${data.userId}, 0))`);

      const sessionIdToUse = explicitSessionId ?? this.idGenerator.generate();

      const [created] = await tx
        .insert(userSessions)
        .values({ ...data, sessionId: sessionIdToUse })
        .returning({ sessionId: userSessions.sessionId });

      createdSessionId = created?.sessionId ?? sessionIdToUse;

      const activeSessions = await tx
        .select({
          sessionId: userSessions.sessionId,
        })
        .from(userSessions)
        .where(
          and(
            eq(userSessions.userId, data.userId),
            isNull(userSessions.revokedAt),
            gt(userSessions.expiresAt, nowIso),
          ),
        )
        .orderBy(asc(userSessions.lastUsedAt), asc(userSessions.createdAt));

      if (activeSessions.length <= maxActiveSessionsPerUser) {
        return;
      }

      const sessionsToRevoke = activeSessions.slice(
        0,
        activeSessions.length - maxActiveSessionsPerUser,
      );
      const sessionIdsToRevoke = sessionsToRevoke.map((s) => s.sessionId);

      evictedSessions = await tx
        .update(userSessions)
        .set({
          revokedAt: nowIso,
          lastUsedAt: nowIso,
        })
        .where(
          and(inArray(userSessions.sessionId, sessionIdsToRevoke), isNull(userSessions.revokedAt)),
        )
        .returning({
          sessionId: userSessions.sessionId,
          jti: userSessions.jti,
          refreshTokenHash: userSessions.refreshTokenHash,
        });
    });

    return { sessionId: createdSessionId, evictedSessions };
  }

  async getSessionByJtiAndUserId(
    jti: string,
    userId: string,
    nowIso: string,
  ): Promise<SessionRecord | null> {
    const [session] = await this.db
      .select(SESSION_LOOKUP_COLUMNS)
      .from(userSessions)
      .where(
        and(
          eq(userSessions.jti, jti),
          eq(userSessions.userId, userId),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, nowIso),
        ),
      )
      .limit(1);

    return session ?? null;
  }

  async findLatestActiveSessionByUserId(
    userId: string,
    nowIso: string,
  ): Promise<SessionRecord | null> {
    const [latestSession] = await this.db
      .select(SESSION_LOOKUP_COLUMNS)
      .from(userSessions)
      .where(
        and(
          eq(userSessions.userId, userId),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, nowIso),
        ),
      )
      .orderBy(desc(userSessions.lastUsedAt), desc(userSessions.createdAt))
      .limit(1);

    return latestSession ?? null;
  }

  async findActiveSessionsByUserId(userId: string, nowIso: string): Promise<SessionRecord[]> {
    return this.db
      .select(SESSION_LOOKUP_COLUMNS)
      .from(userSessions)
      .where(
        and(
          eq(userSessions.userId, userId),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, nowIso),
        ),
      )
      .orderBy(desc(userSessions.lastUsedAt), desc(userSessions.createdAt));
  }

  async findSessionByIdAndUserId(
    sessionId: string,
    userId: string,
    nowIso: string,
  ): Promise<SessionRecord | null> {
    const [session] = await this.db
      .select(SESSION_LOOKUP_COLUMNS)
      .from(userSessions)
      .where(
        and(
          eq(userSessions.sessionId, sessionId),
          eq(userSessions.userId, userId),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, nowIso),
        ),
      )
      .limit(1);

    return session ?? null;
  }

  async rotateSessionWithLock(
    sessionId: string,
    data: {
      expectedSessionJti: string;
      nowIso: string;
      jti: string;
      refreshTokenHash: string;
      ipAddress: string | null;
      deviceBrowser: string | null;
      deviceOs: string | null;
      deviceType: string;
      expiresAt: string;
      lastUsedAt: string;
    },
  ): Promise<RotateSessionResult> {
    const { expectedSessionJti, nowIso, ...updateFields } = data;

    return this.db.transaction(async (tx) => {
      // Serialize concurrent refresh-token rotations for the same sessionId.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${sessionId}, 0))`);

      const [currentSession] = await tx
        .select(SESSION_LOOKUP_COLUMNS)
        .from(userSessions)
        .where(
          and(
            eq(userSessions.sessionId, sessionId),
            isNull(userSessions.revokedAt),
            gt(userSessions.expiresAt, nowIso),
          ),
        )
        .limit(1);

      if (!currentSession) {
        return { rotated: false, reason: 'revoked_or_expired' };
      }

      if (currentSession.jti !== expectedSessionJti) {
        return { rotated: false, reason: 'already_rotated', currentSession };
      }

      await tx
        .update(userSessions)
        .set(updateFields)
        .where(
          and(
            eq(userSessions.sessionId, sessionId),
            eq(userSessions.jti, expectedSessionJti),
            isNull(userSessions.revokedAt),
          ),
        );

      return { rotated: true };
    });
  }

  async revokeSessionsByUserId(
    userId: string,
    nowIso: string,
  ): Promise<Array<{ sessionId: string; jti: string; refreshTokenHash: string }>> {
    return this.db
      .update(userSessions)
      .set({
        revokedAt: nowIso,
        lastUsedAt: nowIso,
      })
      .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
      .returning({
        sessionId: userSessions.sessionId,
        jti: userSessions.jti,
        refreshTokenHash: userSessions.refreshTokenHash,
      });
  }

  async revokeOtherSessionsByUserId(
    userId: string,
    sessionId: string,
    nowIso: string,
  ): Promise<Array<{ sessionId: string; jti: string; refreshTokenHash: string }>> {
    return this.db
      .update(userSessions)
      .set({
        revokedAt: nowIso,
        lastUsedAt: nowIso,
      })
      .where(
        and(
          eq(userSessions.userId, userId),
          isNull(userSessions.revokedAt),
          sql`${userSessions.sessionId} <> ${sessionId}`,
        ),
      )
      .returning({
        sessionId: userSessions.sessionId,
        jti: userSessions.jti,
        refreshTokenHash: userSessions.refreshTokenHash,
      });
  }

  async revokeSessionById(
    sessionId: string,
    nowIso: string,
  ): Promise<{ sessionId: string; jti: string; refreshTokenHash: string; userId: string } | null> {
    const [row] = await this.db
      .update(userSessions)
      .set({
        revokedAt: nowIso,
        lastUsedAt: nowIso,
      })
      .where(and(eq(userSessions.sessionId, sessionId), isNull(userSessions.revokedAt)))
      .returning({
        sessionId: userSessions.sessionId,
        jti: userSessions.jti,
        refreshTokenHash: userSessions.refreshTokenHash,
        userId: userSessions.userId,
      });
    return row ?? null;
  }

  async revokeSessionByJti(
    jti: string,
    nowIso: string,
  ): Promise<{ sessionId: string; jti: string; refreshTokenHash: string; userId: string } | null> {
    const [row] = await this.db
      .update(userSessions)
      .set({
        revokedAt: nowIso,
        lastUsedAt: nowIso,
      })
      .where(and(eq(userSessions.jti, jti), isNull(userSessions.revokedAt)))
      .returning({
        sessionId: userSessions.sessionId,
        jti: userSessions.jti,
        refreshTokenHash: userSessions.refreshTokenHash,
        userId: userSessions.userId,
      });
    return row ?? null;
  }

  async revokeSessionByRefreshTokenHash(
    refreshTokenHash: string,
    nowIso: string,
  ): Promise<{ sessionId: string; jti: string; refreshTokenHash: string; userId: string } | null> {
    const [row] = await this.db
      .update(userSessions)
      .set({
        revokedAt: nowIso,
        lastUsedAt: nowIso,
      })
      .where(
        and(eq(userSessions.refreshTokenHash, refreshTokenHash), isNull(userSessions.revokedAt)),
      )
      .returning({
        sessionId: userSessions.sessionId,
        jti: userSessions.jti,
        refreshTokenHash: userSessions.refreshTokenHash,
        userId: userSessions.userId,
      });
    return row ?? null;
  }

  async revokeExpiredSessions(nowIso: string): Promise<{ sessionId: string }[]> {
    return this.db
      .update(userSessions)
      .set({
        revokedAt: nowIso,
      })
      .where(and(lt(userSessions.expiresAt, nowIso), isNull(userSessions.revokedAt)))
      .returning({
        sessionId: userSessions.sessionId,
      });
  }

  async countActiveSessionsByUserId(userId: string, nowIso: string): Promise<number> {
    const [result] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(userSessions)
      .where(
        and(
          eq(userSessions.userId, userId),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, nowIso),
        ),
      );

    return Number(result?.count ?? 0);
  }
}

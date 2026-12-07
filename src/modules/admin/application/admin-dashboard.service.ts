import { Inject, Injectable, Optional } from '@nestjs/common';

import { and, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { authAuditLogs, quizAttempts, quizzes, tournaments, users } from '@/core/database/schema';

import { stampedeProtectedGetOrSet } from '@/common/cache/stampede-cache.util';
import { CACHE_PROVIDER } from '@/common/ports/cache.provider';

import type { DrizzleDB } from '@/core/database/database.module';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { AdminDashboardStatsDto } from '../dto/admin-dashboard-stats.dto';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const ADMIN_DASHBOARD_CACHE_KEY = 'admin:dashboard:stats:v1';
const ADMIN_DASHBOARD_CACHE_TTL_MS = 30_000;

@Injectable()
export class AdminDashboardService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional()
    @Inject(CACHE_PROVIDER)
    private readonly cache?: CacheProvider,
  ) {}

  async getStats(): Promise<AdminDashboardStatsDto> {
    if (this.cache) {
      return stampedeProtectedGetOrSet(
        this.cache,
        ADMIN_DASHBOARD_CACHE_KEY,
        ADMIN_DASHBOARD_CACHE_TTL_MS,
        () => this.computeStats(),
      );
    }
    return this.computeStats();
  }

  private async computeStats(): Promise<AdminDashboardStatsDto> {
    const now = new Date();
    const sevenDaysAgoIso = new Date(now.getTime() - SEVEN_DAYS_MS).toISOString();
    const oneDayAgoIso = new Date(now.getTime() - TWENTY_FOUR_HOURS_MS).toISOString();

    const [userRows, quizRows, attemptRows, tournamentRows, auditRows] = await Promise.all([
      this.db
        .select({
          totalUsers: sql<number>`count(*)::int`,
          newUsersLast7Days: sql<number>`count(*) filter (where ${users.createdAt} >= ${sevenDaysAgoIso})::int`,
        })
        .from(users)
        .where(isNull(users.deletedAt)),
      this.db
        .select({
          totalQuizzes: sql<number>`count(*)::int`,
          publishedQuizzes: sql<number>`count(*) filter (where ${isNotNull(quizzes.publishedVersionId)})::int`,
        })
        .from(quizzes)
        .where(isNull(quizzes.deletedAt)),
      this.db
        .select({
          totalAttempts: sql<number>`count(*)::int`,
          completedAttempts: sql<number>`count(*) filter (where ${quizAttempts.status} = 'completed')::int`,
          averageScore: sql<number>`coalesce(round(avg(${quizAttempts.scorePercent}) filter (where ${quizAttempts.status} = 'completed' and ${quizAttempts.scorePercent} is not null), 1), 0)::float8`,
        })
        .from(quizAttempts),
      this.db
        .select({
          openTournaments: sql<number>`count(*)::int`,
        })
        .from(tournaments)
        .where(
          and(
            isNull(tournaments.deletedAt),
            inArray(tournaments.status, ['registration', 'ongoing']),
          ),
        ),
      this.db
        .select({
          auditEventsLast24Hours: sql<number>`count(*)::int`,
        })
        .from(authAuditLogs)
        .where(gte(authAuditLogs.createdAt, oneDayAgoIso)),
    ]);

    const u = userRows[0];
    const q = quizRows[0];
    const a = attemptRows[0];
    const t = tournamentRows[0];
    const l = auditRows[0];

    return {
      totalUsers: Number(u?.totalUsers ?? 0),
      newUsersLast7Days: Number(u?.newUsersLast7Days ?? 0),
      totalQuizzes: Number(q?.totalQuizzes ?? 0),
      publishedQuizzes: Number(q?.publishedQuizzes ?? 0),
      totalAttempts: Number(a?.totalAttempts ?? 0),
      completedAttempts: Number(a?.completedAttempts ?? 0),
      averageScore: Number(a?.averageScore ?? 0),
      openTournaments: Number(t?.openTournaments ?? 0),
      auditEventsLast24Hours: Number(l?.auditEventsLast24Hours ?? 0),
      generatedAt: now.toISOString(),
    };
  }
}

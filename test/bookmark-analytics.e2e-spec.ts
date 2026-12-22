/// <reference types="jest" />
import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PinoLogger } from 'nestjs-pino';
import { Pool } from 'pg';
import type { DrizzleDB } from '@/core/database/database.module';
import * as schema from '@/core/database/schema';
import {
  bookmarkCollections,
  bookmarkedQuizzes,
  quizzes,
  quizStats,
  users,
} from '@/core/database/schema';
import { BookmarkCommandService } from '@/modules/bookmark/domain/bookmark-command.service';
import { BookmarkAnalyticsEventHandler } from '@/modules/bookmark/domain/events/bookmark-analytics-event-handler.service';
import { BookmarkDomainEventBus } from '@/modules/bookmark/domain/events/bookmark-domain.event-bus';
import { BookmarkCollectionRepository } from '@/modules/bookmark/infrastructure/repositories/bookmark-collection.repository';
import { BookmarkRepository } from '@/modules/bookmark/infrastructure/repositories/bookmark.repository';
import { PopularityService } from '@/modules/quiz/domain/analytics/popularity.service';
import { QuizAnalyticsService } from '@/modules/quiz/domain/analytics/quiz-analytics.service';
import { TrendingService } from '@/modules/quiz/domain/analytics/trending.service';
import { MetricsRepository } from '@/modules/quiz/infrastructure/repositories/metrics.repository';
import { QuizAnalyticsRepository } from '@/modules/quiz/infrastructure/repositories/quiz-analytics.repository';

function createLogger(context: string): PinoLogger {
  const logger = new PinoLogger({ pinoHttp: { level: 'silent' } });
  logger.setContext(context);
  return logger;
}

describe('Bulk bookmark events refresh quiz_stats (e2e)', () => {
  const hasRequiredEnv = Boolean(process.env.DATABASE_URL);

  if (!hasRequiredEnv) {
    console.warn('[bookmark-bulk-events] missing DATABASE_URL; skipping suite.');
  }

  const suite = hasRequiredEnv ? describe : describe.skip;
  suite('bookmark-bulk-events', () => {
    let pool: Pool;
    let db: DrizzleDB;
    let ownerUserId: string;
    let otherUserIds: string[] = [];
    let quizIds: string[] = [];
    let collectionId: string;
    let commandService: BookmarkCommandService;
    let eventBus: BookmarkDomainEventBus;
    let analyticsServiceRef: { refreshBookmarkMetrics: (quizId: string) => Promise<void> };

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL });
      db = drizzle(pool, { schema });

      const stamp = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;

      const createdUsers = await db
        .insert(users)
        .values(
          [
            { sequence: 0, role: 'user' as const },
            { sequence: 1, role: 'user' as const },
          ].map(({ sequence, role }) => ({
            email: `bookmark-bulk-${stamp}-${sequence}@quiz.local`,
            username: `bookmark_bulk_${stamp.replaceAll('-', '_')}_${sequence}`,
            passwordHash: 'not-used-by-this-test',
            role,
            isVerified: true,
          })),
        )
        .returning({ userId: users.userId });

      ownerUserId = createdUsers[0].userId;
      otherUserIds = [createdUsers[1].userId];

      const createdQuizzes = await db
        .insert(quizzes)
        .values(
          [0, 1, 2].map((sequence) => ({
            title: `Bulk bookmark ${stamp} #${sequence}`,
            slug: `bulk-bookmark-${stamp}-${sequence}`,
          })),
        )
        .returning({ quizId: quizzes.quizId });
      quizIds = createdQuizzes.map((row) => row.quizId);

      const [collection] = await db
        .insert(bookmarkCollections)
        .values({
          userId: ownerUserId,
          name: `Bulk Add List ${stamp}`,
          description: null,
        })
        .returning({ collectionId: bookmarkCollections.collectionId });
      collectionId = collection.collectionId;

      const bookmarkRepository = new BookmarkRepository(db);
      const collectionRepository = new BookmarkCollectionRepository(db);
      eventBus = new BookmarkDomainEventBus(createLogger(BookmarkDomainEventBus.name));

      const metricsRepository = new MetricsRepository(db, createLogger(MetricsRepository.name));
      const analyticsRepository = new QuizAnalyticsRepository(db);
      const trendingService = new TrendingService(
        metricsRepository,
        createLogger(TrendingService.name),
      );
      const popularityService = new PopularityService(
        metricsRepository,
        analyticsRepository,
        createLogger(PopularityService.name),
      );
      analyticsServiceRef = new QuizAnalyticsService(
        analyticsRepository,
        metricsRepository,
        trendingService,
        popularityService,
        createLogger(QuizAnalyticsService.name),
      );

      new BookmarkAnalyticsEventHandler(
        { subscribe: eventBus.subscribe.bind(eventBus) } as never,
        analyticsServiceRef as never,
        createLogger(BookmarkAnalyticsEventHandler.name),
      ).onModuleInit();

      commandService = new BookmarkCommandService(
        bookmarkRepository,
        collectionRepository,
        {} as never,
        eventBus,
        createLogger(BookmarkCommandService.name),
      );
    });

    afterAll(async () => {
      if (quizIds.length > 0) {
        await db.delete(bookmarkedQuizzes).where(eq(bookmarkedQuizzes.collectionId, collectionId));
      }
      if (collectionId) {
        await db
          .delete(bookmarkCollections)
          .where(eq(bookmarkCollections.collectionId, collectionId));
      }
      for (const quizId of quizIds) {
        await db.delete(quizzes).where(eq(quizzes.quizId, quizId));
      }
      if (ownerUserId) {
        await db.delete(users).where(eq(users.userId, ownerUserId));
      }
      for (const userId of otherUserIds) {
        await db.delete(users).where(eq(users.userId, userId));
      }
      if (pool) {
        await pool.end();
      }
    });

    async function readBookmarkCount(quizId: string): Promise<number | null> {
      const [row] = await db
        .select({ bookmarkCount: quizStats.bookmarkCount })
        .from(quizStats)
        .where(eq(quizStats.quizId, quizId));
      return row ? Number(row.bookmarkCount) : null;
    }

    async function waitForBookmarkCount(
      quizId: string,
      expected: number,
      timeoutMs = 5_000,
    ): Promise<number> {
      const deadline = Date.now() + timeoutMs;
      let lastSeen: number | null = null;
      while (Date.now() < deadline) {
        lastSeen = await readBookmarkCount(quizId);
        if (lastSeen === expected) {
          return lastSeen;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(
        `Timed out waiting for quiz_stats.bookmark_count of ${quizId} to reach ${expected} (last seen ${lastSeen})`,
      );
    }

    it('emits one event per row added, refreshing quiz_stats for every distinct quiz', async () => {
      const ownerPayload = { sub: ownerUserId, email: 'owner@quiz.local', username: 'owner', role: 'user' as const };
      const addedCount = await commandService.addBookmarksBulk(ownerPayload, collectionId, quizIds);
      expect(addedCount).toBe(3);

      for (const quizId of quizIds) {
        await expect(waitForBookmarkCount(quizId, 1)).resolves.toBe(1);
      }

      const secondPass = await commandService.addBookmarksBulk(ownerPayload, collectionId, quizIds);
      expect(secondPass).toBe(0);

      for (const quizId of quizIds) {
        await expect(waitForBookmarkCount(quizId, 1)).resolves.toBe(1);
      }

      const insertedRows = await db
        .select({
          bookmarkId: bookmarkedQuizzes.bookmarkId,
          quizId: bookmarkedQuizzes.quizId,
        })
        .from(bookmarkedQuizzes)
        .where(eq(bookmarkedQuizzes.collectionId, collectionId));
      expect(insertedRows).toHaveLength(3);
    });

    it('emits one event per row removed and drops quiz_stats back to 0', async () => {
      const ownerPayload = { sub: ownerUserId, email: 'owner@quiz.local', username: 'owner', role: 'user' as const };
      const removedCount = await commandService.removeBookmarksBulk(
        ownerPayload,
        collectionId,
        quizIds,
      );
      expect(removedCount).toBe(3);

      for (const quizId of quizIds) {
        await expect(waitForBookmarkCount(quizId, 0)).resolves.toBe(0);
      }

      const remaining = await db
        .select({ bookmarkId: bookmarkedQuizzes.bookmarkId })
        .from(bookmarkedQuizzes)
        .where(eq(bookmarkedQuizzes.collectionId, collectionId));
      expect(remaining).toHaveLength(0);
    });
  });
});

describe('Bookmark metric distinct-user semantics (e2e)', () => {
  const hasRequiredEnv = Boolean(process.env.DATABASE_URL);

  if (!hasRequiredEnv) {
    console.warn('[bookmark-metrics-distinct-users] missing DATABASE_URL; skipping suite.');
  }

  const suite = hasRequiredEnv ? describe : describe.skip;
  suite('bookmark-metrics-distinct-users', () => {
    let pool: Pool;
    let db: DrizzleDB;
    let quizId: string;
    let userIds: string[] = [];
    let metricsRepository: MetricsRepository;
    let analyticsRepository: QuizAnalyticsRepository;
    let analyticsService: QuizAnalyticsService;

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL });
      db = drizzle(pool, { schema });

      metricsRepository = new MetricsRepository(db, createLogger(MetricsRepository.name));
      analyticsRepository = new QuizAnalyticsRepository(db);
      analyticsService = new QuizAnalyticsService(
        analyticsRepository,
        metricsRepository,
        new TrendingService(metricsRepository, createLogger(TrendingService.name)),
        new PopularityService(metricsRepository, analyticsRepository, createLogger(PopularityService.name)),
        createLogger(QuizAnalyticsService.name),
      );

      const stamp = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
      const createdUsers = await db
        .insert(users)
        .values(
          [1, 2].map((sequence) => ({
            email: `bookmark-metric-${stamp}-${sequence}@quiz.local`,
            username: `bookmark_metric_${stamp.replaceAll('-', '_')}_${sequence}`,
            passwordHash: 'not-used-by-this-test',
            role: 'user' as const,
            isVerified: true,
          })),
        )
        .returning({ userId: users.userId });
      userIds = createdUsers.map((row) => row.userId);

      const [quiz] = await db
        .insert(quizzes)
        .values({
          title: `Bookmark metric ${stamp}`,
          slug: `bookmark-metric-${stamp}`,
        })
        .returning({ quizId: quizzes.quizId });
      quizId = quiz.quizId;

      const collections = await db
        .insert(bookmarkCollections)
        .values([
          { userId: userIds[0], name: `Primary ${stamp}` },
          { userId: userIds[0], name: `Secondary ${stamp}` },
          { userId: userIds[1], name: `Other owner ${stamp}` },
        ])
        .returning({ collectionId: bookmarkCollections.collectionId });

      await db.insert(bookmarkedQuizzes).values(
        collections.map(({ collectionId }) => ({
          collectionId,
          quizId,
        })),
      );
    });

    afterAll(async () => {
      if (quizId) {
        await db.delete(quizzes).where(eq(quizzes.quizId, quizId));
      }
      for (const userId of userIds) {
        await db.delete(users).where(eq(users.userId, userId));
      }
      if (pool) {
        await pool.end();
      }
    });

    it('counts distinct collection owners in MetricsRepository', async () => {
      await expect(metricsRepository.calculateBookmarkCount(quizId)).resolves.toBe(2);
    });

    it('counts distinct collection owners in QuizAnalyticsRepository', async () => {
      await expect(analyticsRepository.aggregateBookmarksByQuiz(quizId)).resolves.toBe(2);
    });

    it('replaces a drifted quiz_stats bookmark count through refreshBookmarkMetrics', async () => {
      await analyticsRepository.upsertQuizStats(quizId, { bookmarkCount: 999 });

      await analyticsService.refreshBookmarkMetrics(quizId);

      const [stats] = await db
        .select({ bookmarkCount: quizStats.bookmarkCount })
        .from(quizStats)
        .where(eq(quizStats.quizId, quizId));
      expect(stats?.bookmarkCount).toBe(2);
    });
  });
});

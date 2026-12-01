import { AdminDashboardService } from './admin-dashboard.service';

import type { DrizzleDB } from '@/core/database/database.module';

describe('AdminDashboardService', () => {
  it('aggregates platform user, quiz, attempt, tournament, and audit counts', async () => {
    const queryResults = [
      [{ totalUsers: 120, newUsersLast7Days: 14 }],
      [{ totalQuizzes: 45, publishedQuizzes: 38 }],
      [{ totalAttempts: 900, completedAttempts: 750, averageScore: 78.5 }],
      [{ openTournaments: 3 }],
      [{ auditEventsLast24Hours: 22 }],
    ];
    let callIndex = 0;

    const db = {
      select: () => {
        const result = queryResults[callIndex] ?? [];
        callIndex += 1;
        const builder = {
          from: () => builder,
          where: () => builder,
          then: (onFulfilled?: (value: unknown) => unknown) =>
            Promise.resolve(result).then(onFulfilled),
        };
        return builder;
      },
    } as unknown as DrizzleDB;

    const service = new AdminDashboardService(db);
    const stats = await service.getStats();

    expect(stats.totalUsers).toBe(120);
    expect(stats.newUsersLast7Days).toBe(14);
    expect(stats.totalQuizzes).toBe(45);
    expect(stats.publishedQuizzes).toBe(38);
    expect(stats.totalAttempts).toBe(900);
    expect(stats.completedAttempts).toBe(750);
    expect(stats.averageScore).toBe(78.5);
    expect(stats.openTournaments).toBe(3);
    expect(stats.auditEventsLast24Hours).toBe(22);
    expect(new Date(stats.generatedAt).toString()).not.toBe('Invalid Date');
  });

  it('defaults empty rows to zeroes safely', async () => {
    const db = {
      select: () => {
        const builder = {
          from: () => builder,
          where: () => builder,
          then: (onFulfilled?: (value: unknown) => unknown) =>
            Promise.resolve([]).then(onFulfilled),
        };
        return builder;
      },
    } as unknown as DrizzleDB;

    const service = new AdminDashboardService(db);
    const stats = await service.getStats();

    expect(stats.totalUsers).toBe(0);
    expect(stats.publishedQuizzes).toBe(0);
    expect(stats.averageScore).toBe(0);
    expect(stats.openTournaments).toBe(0);
    expect(stats.auditEventsLast24Hours).toBe(0);
  });
});

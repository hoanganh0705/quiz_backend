import { QuizStatsHistoryService } from './quiz-stats-history.service';

import type { QuizStatsHistoryRepository } from '../infrastructure/repositories/quiz-stats-history.repository';

describe('QuizStatsHistoryService (Q-17 UTC bucketing & repository delegation)', () => {
  it('aligns UTC hourly buckets from repository without local-timezone drift', async () => {
    const now = new Date();
    const currentUtcHour = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), 0, 0),
    );
    const utcStringWithoutOffset = currentUtcHour.toISOString().replace('T', ' ').replace('Z', '');

    const repo = {
      countCommentsForQuiz: jest.fn().mockResolvedValue(7),
      fetchRawHistoryBuckets: jest.fn().mockResolvedValue([
        {
          bucket_start: utcStringWithoutOffset,
          attempts: 12,
          completions: 9,
          unique_players: 6,
        },
      ]),
    } as unknown as QuizStatsHistoryRepository;

    const service = new QuizStatsHistoryService(repo);
    const points = await service.fetchHistoryPoints('q1', '7d', 'hour');

    const expectedKey = `${currentUtcHour.getUTCFullYear()}-${String(currentUtcHour.getUTCMonth() + 1).padStart(2, '0')}-${String(currentUtcHour.getUTCDate()).padStart(2, '0')}T${String(currentUtcHour.getUTCHours()).padStart(2, '0')}:00:00Z`;
    const matched = points.find((p) => p.date === expectedKey);

    expect(matched).toEqual({
      date: expectedKey,
      attempts: 12,
      completions: 9,
      uniquePlayers: 6,
    });
    expect(await service.countCommentsForQuiz('q1')).toBe(7);
  });
});

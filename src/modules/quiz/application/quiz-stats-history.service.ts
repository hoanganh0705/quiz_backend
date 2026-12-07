import { Injectable } from '@nestjs/common';

import { QuizStatsHistoryRepository } from '../infrastructure/repositories/quiz-stats-history.repository';

import type { QuizStatsHistoryPointDto } from '../dto/response/quiz-stats-history-point.dto';

type HistoryRange = '7d' | '30d';
type HistoryBucket = 'day' | 'hour';

@Injectable()
export class QuizStatsHistoryService {
  constructor(private readonly historyRepository: QuizStatsHistoryRepository) {}

  async countCommentsForQuiz(quizId: string): Promise<number> {
    return this.historyRepository.countCommentsForQuiz(quizId);
  }

  fetchRecentActivity(quizId: string, days: number): Promise<QuizStatsHistoryPointDto[]> {
    return this.fetchHistoryPoints(quizId, days === 7 ? '7d' : '30d', 'day');
  }

  async fetchHistoryPoints(
    quizId: string,
    range: HistoryRange,
    bucket: HistoryBucket,
  ): Promise<QuizStatsHistoryPointDto[]> {
    const days = range === '7d' ? 7 : 30;
    const rawRows = await this.historyRepository.fetchRawHistoryBuckets(quizId, days, bucket);

    const buckets = new Map<
      string,
      { attempts: number; completions: number; uniquePlayers: number }
    >();
    for (const r of rawRows) {
      const parsed = parseUtcTimestamp(r.bucket_start);
      const key = formatBucketKey(parsed, bucket);
      buckets.set(key, {
        attempts: Number(r.attempts ?? 0),
        completions: Number(r.completions ?? 0),
        uniquePlayers: Number(r.unique_players ?? 0),
      });
    }

    const points: QuizStatsHistoryPointDto[] = [];
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
      const point = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
      if (bucket === 'hour') {
        for (let h = 0; h < 24; h++) {
          const slot = new Date(point);
          slot.setUTCHours(h, 0, 0, 0);
          if (slot.getTime() > now.getTime()) continue;
          const key = formatBucketKey(slot, 'hour');
          const v = buckets.get(key);
          points.push({
            date: key,
            attempts: v?.attempts ?? 0,
            completions: v?.completions ?? 0,
            uniquePlayers: v?.uniquePlayers ?? 0,
          });
        }
      } else {
        const key = formatBucketKey(point, 'day');
        const v = buckets.get(key);
        points.push({
          date: key,
          attempts: v?.attempts ?? 0,
          completions: v?.completions ?? 0,
          uniquePlayers: v?.uniquePlayers ?? 0,
        });
      }
    }

    return points;
  }
}

function parseUtcTimestamp(raw: Date | string): Date {
  if (raw instanceof Date) {
    return raw;
  }
  const hasOffset = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw);
  return new Date(hasOffset ? raw : `${raw.replace(' ', 'T')}Z`);
}

function formatBucketKey(date: Date, bucket: HistoryBucket): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  if (bucket === 'hour') {
    const hh = String(date.getUTCHours()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:00:00Z`;
  }
  return `${yyyy}-${mm}-${dd}`;
}

import { Inject, Injectable } from '@nestjs/common';
import {
  DAILY_CHALLENGE_REPOSITORY_PORT,
  type DailyChallengeAttemptRow,
  type DailyChallengeRepositoryPort,
} from '../domain/ports/daily-challenge-repository.port';
import {
  QUIZ_QUESTION_REPOSITORY_PORT,
  type QuizQuestionRepositoryPort,
} from '@/modules/quiz/domain/ports/quiz-question-repository.port';
import type { DailyChallengeResponseDto } from '../dto/response/daily-challenge-response.dto';
import type {
  DailyChallengeAnswerResponseDto,
  DailyChallengeHistoryResponseDto,
} from '../dto/response/daily-challenge-history-response.dto';
import type {
  DailyChallengeAnswerDto,
  DailyChallengeHistoryQueryDto,
} from '../dto/request/daily-challenge-queries.dto';
import {
  DailyChallengeConflictError,
  DailyChallengeNotFoundError,
} from '../domain/errors/daily-challenge.errors';
import {
  MAX_STREAK_FREEZES,
  STREAK_FREEZE_MILESTONES,
  computeDailyChallengeStreak,
  getNextFreezeMilestone,
  resolveEarnedFreezeMilestone,
  shouldAutoApplyYesterdayFreeze,
} from '../domain/daily-challenge-streak.util';
import { DailyChallengeDomainEventBus } from '../domain/events/daily-challenge-domain.event-bus';
import { DailyChallengeCompletedEvent } from '../domain/events/daily-challenge-domain.events';
import { createCorrelationId, getCorrelationId } from '@/common/interceptors/correlation-id';
import { decodeBase64JsonCursor, encodeBase64JsonCursor } from '@/common/utils/cursor.util';
import {
  SKIPPED_ANSWER_SENTINEL,
  type DailyChallengeDifficulty,
  type DailyChallengeHistoryItem,
  type DailyChallengeStreakFreezeSnapshot,
} from '../domain/types/daily-challenge.types';
import {
  DAILY_CHALLENGE_OUTBOX_PORT,
  type DailyChallengeOutboxPort,
} from '../domain/ports/daily-challenge-outbox.port';

const HISTORY_DEFAULT_LIMIT = 5;

@Injectable()
export class DailyChallengeApplicationService {
  constructor(
    @Inject(DAILY_CHALLENGE_REPOSITORY_PORT)
    private readonly repository: DailyChallengeRepositoryPort,
    @Inject(QUIZ_QUESTION_REPOSITORY_PORT)
    private readonly quizQuestionRepository: QuizQuestionRepositoryPort,
    private readonly eventBus: DailyChallengeDomainEventBus,
    @Inject(DAILY_CHALLENGE_OUTBOX_PORT)
    private readonly xpOutbox: DailyChallengeOutboxPort,
  ) {}

  async getToday(userId: string | null): Promise<DailyChallengeResponseDto> {
    const today = this.todayUtcDate();
    const nowIso = new Date().toISOString();

    const row = await this.repository.findByDate(today);
    if (!row) {
      const expired = await this.repository.findMostRecentExpired(nowIso);
      if (expired) {
        const streakState = userId
          ? await this.resolveUserStreakState(userId, today, nowIso)
          : null;
        return this.buildResponseDto(
          expired,
          userId,
          'expired',
          null,
          streakState?.streak ?? null,
          streakState?.streakFreeze ?? null,
        );
      }
      throw new DailyChallengeNotFoundError();
    }

    const [attempt, streakState] = userId
      ? await Promise.all([
          this.repository.findAttempt(row.challengeId, userId),
          this.resolveUserStreakState(userId, today, nowIso),
        ])
      : [null, null];
    const status = attempt?.completedAt ? 'completed' : 'pending';

    return this.buildResponseDto(
      row,
      userId,
      status,
      attempt,
      streakState?.streak ?? null,
      streakState?.streakFreeze ?? null,
    );
  }

  async getHistory(
    userId: string | null,
    query: DailyChallengeHistoryQueryDto,
  ): Promise<DailyChallengeHistoryResponseDto> {
    const limit = query.limit ?? HISTORY_DEFAULT_LIMIT;

    if (userId === null) {
      return {
        items: [],
        pagination: {
          kind: 'cursor' as const,
          limit,
          hasNextPage: false,
          nextCursor: null,
        },
      };
    }

    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const result = await this.repository.listUserHistory({
      userId,
      cursor,
      limit,
    });

    const lastItem = result.items.at(-1);
    const nextCursor =
      result.hasNextPage && lastItem
        ? encodeCursor({ challengeDate: lastItem.challengeDate, challengeId: lastItem.challengeId })
        : null;

    return {
      items: result.items.map((row) => this.toHistoryItem(row)),
      pagination: {
        kind: 'cursor' as const,
        limit,
        hasNextPage: result.hasNextPage,
        nextCursor,
      },
    };
  }

  async submitAnswer(
    userId: string,
    payload: DailyChallengeAnswerDto,
  ): Promise<DailyChallengeAnswerResponseDto> {
    const today = this.todayUtcDate();
    const row = await this.repository.findByDate(today);
    if (!row) {
      throw new DailyChallengeNotFoundError();
    }

    let completedEvent: DailyChallengeCompletedEvent | null = null;

    const response = await this.repository.runInTransaction(async (tx, helpers) => {
      const attempt = await helpers.lockAttemptForUpdate({
        challengeId: row.challengeId,
        userId,
      });

      if (attempt?.completedAt !== null && attempt?.completedAt !== undefined) {
        throw new DailyChallengeConflictError('Daily challenge has already been completed.');
      }

      const nextIndex = attempt?.nextQuestionIndex ?? 0;

      if (payload.questionIndex !== nextIndex) {
        throw new DailyChallengeConflictError();
      }

      const currentQuestion = await this.quizQuestionRepository.getQuestionByPosition(
        row.quizVersionId,
        nextIndex,
      );

      if (!currentQuestion) {
        throw new DailyChallengeNotFoundError(
          'Daily challenge question at the requested index could not be located.',
        );
      }

      const totalQuestions = row.totalQuestions ?? 0;
      const answer = payload.selectedOptionId ?? null;
      const correct =
        answer !== null &&
        currentQuestion.optionId === answer &&
        currentQuestion.optionIsCorrect === true;

      let explanation: string | null = currentQuestion.explanation ?? null;
      let correctOptionExplanation: string | null = currentQuestion.optionExplanation ?? null;
      let selectedOptionExplanation: string | null =
        answer !== null && currentQuestion.optionId === answer
          ? (currentQuestion.optionExplanation ?? null)
          : null;

      if (typeof this.quizQuestionRepository.getQuestionById === 'function') {
        const optionRows = await this.quizQuestionRepository.getQuestionById(
          currentQuestion.questionId,
        );
        if (Array.isArray(optionRows) && optionRows.length > 0) {
          explanation = optionRows[0]?.explanation ?? explanation;
          const correctRow = optionRows.find((r) => r.optionIsCorrect === true);
          if (correctRow) {
            correctOptionExplanation = correctRow.optionExplanation ?? correctOptionExplanation;
          }
          if (answer !== null) {
            const selectedRow = optionRows.find((r) => r.optionId === answer);
            selectedOptionExplanation = selectedRow?.optionExplanation ?? null;
          }
        }
      }

      const nextAnswers = this.buildNextAnswers(attempt?.answers ?? [], nextIndex, answer);
      const nextQuestionIndex = nextIndex + 1;
      const completed = nextQuestionIndex >= totalQuestions;

      let scorePercent: string | null = null;
      const nowIso = new Date().toISOString();

      if (completed) {
        const allQuestions = await this.quizQuestionRepository.getQuestionsByVersionId(
          row.quizVersionId,
        );
        const finalScorePercent =
          totalQuestions > 0
            ? this.computeScorePercent(allQuestions, nextAnswers, totalQuestions).toFixed(2)
            : '0.00';
        const correctCount = this.computeCorrectCount(allQuestions, nextAnswers);
        scorePercent = finalScorePercent;

        completedEvent = new DailyChallengeCompletedEvent(
          row.challengeId,
          userId,
          finalScorePercent,
          correctCount,
          totalQuestions,
          nowIso,
          row.rewardXp,
        );

        if (row.rewardXp > 0) {
          await this.xpOutbox.scheduleXpOutbox(
            {
              userId,
              challengeId: row.challengeId,
              amount: row.rewardXp,
              idempotencyKey: `xp:${userId}:daily_challenge:${row.challengeId}`,
              correlationId: getCorrelationId() ?? createCorrelationId(),
              timestamp: nowIso,
            },
            tx,
            nowIso,
          );
        }
      }

      await helpers.upsertAttempt({
        challengeId: row.challengeId,
        userId,
        answers: nextAnswers,
        nextQuestionIndex,
        totalQuestions,
        scorePercent,
        completedAt: completed ? nowIso : null,
        nowIso,
      });

      return {
        correct,
        nextQuestionIndex,
        totalQuestions,
        completed,
        scorePercent: scorePercent !== null ? Number(scorePercent) : null,
        explanation,
        selectedOptionExplanation,
        correctOptionExplanation,
      };
    });

    // Emit in-process domain event only after the DB transaction commits.
    if (completedEvent !== null) {
      this.eventBus.emitCompleted(completedEvent);
    }

    if (response.completed) {
      const streakState = await this.resolveUserStreakState(
        userId,
        today,
        new Date().toISOString(),
        { awardMilestones: true, includeTodayCompleted: true },
      );
      return {
        ...response,
        streak: streakState.streak,
        streakFreeze: streakState.streakFreeze,
      };
    }

    return response;
  }

  private buildNextAnswers(
    previousAnswers: readonly string[],
    nextIndex: number,
    answer: string | null,
  ): string[] {
    const padded =
      previousAnswers.length <= nextIndex
        ? [
            ...previousAnswers,
            ...Array(nextIndex - previousAnswers.length).fill(SKIPPED_ANSWER_SENTINEL),
          ]
        : previousAnswers;
    const value = answer ?? SKIPPED_ANSWER_SENTINEL;
    return [...padded.slice(0, nextIndex), value, ...padded.slice(nextIndex + 1)];
  }

  private toHistoryItem(row: DailyChallengeHistoryItem) {
    return {
      date: row.challengeDate,
      quizId: row.quizId,
      quizTitle: row.quizTitle ?? 'Untitled quiz',
      slug: row.quizSlug ?? '',
      difficulty: row.difficulty ?? ('medium' as const),
      score: row.scorePercent !== null ? Number(row.scorePercent) : 0,
      rank: 0,
    };
  }

  private computeScorePercent(
    allQuestions: ReadonlyArray<{
      questionId: string;
      optionId: string | null;
      optionIsCorrect: boolean | null;
    }>,
    answers: readonly string[],
    totalQuestions?: number,
  ): number {
    const correct = this.computeCorrectCount(allQuestions, answers);
    const count =
      totalQuestions && totalQuestions > 0
        ? totalQuestions
        : new Set(allQuestions.map((q) => q.questionId)).size;
    return count > 0 ? (correct / count) * 100 : 0;
  }

  private computeCorrectCount(
    allQuestions: ReadonlyArray<{
      questionId: string;
      optionId: string | null;
      optionIsCorrect: boolean | null;
    }>,
    answers: readonly string[],
  ): number {
    const distinctQuestionIds: string[] = [];
    const questionCorrectOption = new Map<string, string>();
    for (const q of allQuestions) {
      if (!distinctQuestionIds.includes(q.questionId)) {
        distinctQuestionIds.push(q.questionId);
      }
      if (q.optionId !== null && q.optionIsCorrect === true) {
        questionCorrectOption.set(q.questionId, q.optionId);
      }
    }

    let correct = 0;
    for (let i = 0; i < answers.length; i += 1) {
      const answer = answers[i];
      if (!answer || answer === SKIPPED_ANSWER_SENTINEL) continue;
      const qId = distinctQuestionIds[i];
      if (!qId) continue;
      if (questionCorrectOption.get(qId) === answer) correct += 1;
    }
    return correct;
  }

  private async resolveUserStreakState(
    userId: string,
    today: string,
    nowIso: string,
    options?: {
      readonly awardMilestones?: boolean;
      readonly includeTodayCompleted?: boolean;
    },
  ): Promise<{
    streak: number;
    streakFreeze: DailyChallengeStreakFreezeSnapshot | null;
  }> {
    const completedDatesRaw = await this.repository.getCompletedChallengeDatesDesc(userId, today);
    const completedDates =
      options?.includeTodayCompleted && !completedDatesRaw.some((d) => d.slice(0, 10) === today)
        ? [today, ...completedDatesRaw]
        : completedDatesRaw;

    if (
      typeof this.repository.getStreakFreezeBalance !== 'function' ||
      typeof this.repository.getFrozenChallengeDatesDesc !== 'function'
    ) {
      return {
        streak: computeDailyChallengeStreak(completedDates, today),
        streakFreeze: null,
      };
    }

    const [balance, initialFrozenDates] = await Promise.all([
      this.repository.getStreakFreezeBalance(userId),
      this.repository.getFrozenChallengeDatesDesc(userId, today),
    ]);

    let freezeCount = balance.freezeCount;
    let lastMilestoneAwarded = balance.lastMilestoneAwarded;
    let frozenDates = initialFrozenDates;
    let freezeAppliedForDate: string | null = null;

    const autoFreezeDate = shouldAutoApplyYesterdayFreeze(
      completedDates,
      frozenDates,
      today,
      freezeCount,
    );
    if (autoFreezeDate && typeof this.repository.consumeStreakFreezeForDate === 'function') {
      const consumed = await this.repository.consumeStreakFreezeForDate({
        userId,
        frozenDate: autoFreezeDate,
        nowIso,
      });
      freezeCount = consumed.freezeCount;
      lastMilestoneAwarded = consumed.lastMilestoneAwarded;
      if (consumed.applied) {
        freezeAppliedForDate = autoFreezeDate;
        frozenDates = [autoFreezeDate, ...frozenDates];
      }
    }

    const streak = computeDailyChallengeStreak(completedDates, today, frozenDates);

    if (
      streak === 0 &&
      lastMilestoneAwarded > 0 &&
      typeof this.repository.resetStreakFreezeMilestone === 'function'
    ) {
      await this.repository.resetStreakFreezeMilestone(userId, nowIso);
      lastMilestoneAwarded = 0;
    }

    let justEarnedMilestone: 3 | 7 | 14 | null = null;
    if (options?.awardMilestones) {
      const earnedMilestone = resolveEarnedFreezeMilestone(streak, lastMilestoneAwarded);
      if (
        earnedMilestone !== null &&
        typeof this.repository.awardStreakFreezeMilestone === 'function'
      ) {
        const awarded = await this.repository.awardStreakFreezeMilestone({
          userId,
          milestone: earnedMilestone,
          maxFreezes: MAX_STREAK_FREEZES,
          nowIso,
        });
        freezeCount = awarded.freezeCount;
        lastMilestoneAwarded = awarded.lastMilestoneAwarded;
        if (awarded.awarded) {
          justEarnedMilestone = earnedMilestone;
        }
      }
    }

    return {
      streak,
      streakFreeze: {
        count: freezeCount,
        maxCount: MAX_STREAK_FREEZES,
        milestones: STREAK_FREEZE_MILESTONES,
        nextMilestone: getNextFreezeMilestone(streak, lastMilestoneAwarded),
        justEarnedMilestone,
        freezeAppliedForDate,
        frozenDates,
      },
    };
  }

  private buildResponseDto(
    row: {
      challengeId: string;
      challengeDate: string;
      quizId: string;
      rewardXp: number;
      createdAt: string;
      expiresAt: string;
      quizTitle?: string;
      quizSlug?: string;
      difficulty?: DailyChallengeDifficulty;
      totalQuestions?: number;
      categoryName?: string | null;
    },
    _userId: string | null,
    status: 'pending' | 'completed' | 'expired',
    attempt?: DailyChallengeAttemptRow | null,
    streak: number | null = null,
    streakFreeze: DailyChallengeStreakFreezeSnapshot | null = null,
  ): DailyChallengeResponseDto {
    return {
      date: row.challengeDate,
      quizId: row.quizId,
      quizTitle: row.quizTitle ?? '',
      slug: row.quizSlug ?? '',
      difficulty: row.difficulty ?? 'medium',
      questionCount: row.totalQuestions ?? 0,
      rewardXp: row.rewardXp,
      expiresAt: row.expiresAt,
      status,
      scorePercent:
        attempt?.scorePercent !== null && attempt?.scorePercent !== undefined
          ? Number(attempt.scorePercent)
          : null,
      rank: null,
      categoryName: row.categoryName ?? null,
      streak,
      ...(streakFreeze ? { streakFreeze } : {}),
    };
  }

  private todayUtcDate(): string {
    return new Date().toISOString().slice(0, 10);
  }
}

function encodeCursor(cursor: { challengeDate: string; challengeId: string }): string {
  return encodeBase64JsonCursor(cursor);
}

function decodeCursor(cursor: string): { challengeDate: string; challengeId: string } | null {
  try {
    const parsed = decodeBase64JsonCursor<{ challengeDate: string; challengeId: string }>(cursor);
    if (typeof parsed.challengeDate === 'string' && typeof parsed.challengeId === 'string') {
      return { challengeDate: parsed.challengeDate, challengeId: parsed.challengeId };
    }
    return null;
  } catch {
    return null;
  }
}

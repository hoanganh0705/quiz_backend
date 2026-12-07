import { Inject, Injectable, OnModuleInit, OnModuleDestroy, Optional } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ACHIEVEMENT_REPOSITORY_PORT } from '../repositories/achievement.repository';
import type {
  AchievementRepositoryPort,
  BadgeRuleRow,
  BadgeDefinitionRow,
} from '../repositories/achievement.repository';
import { RuleEngineService } from '../../domain/services/rule-engine.service';
import { SCHEDULED_EVALUATION } from '../../domain/constants/achievement.constants';
import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT, type RedisCircuitPort } from '@/common/ports/redis-circuit.port';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';
import { MetricsRegistry } from '@/core/observability/metrics.registry';

const SCHEDULED_EVALUATION_LOCK_KEY = 'achievement:cron:scheduled_evaluation';
const SCHEDULED_EVALUATION_LOCK_TTL_MS = 30 * 60 * 1000;
const SCHEDULED_EVALUATION_JOB = 'achievement-scheduled-evaluation';

export interface ScheduledEvaluationConfig {
  enabled: boolean;
  cronExpression: string;
  batchSize: number;
  staggerDelayMs: number;
}

export interface EvaluationResult {
  badgeId: string;
  slug: string;
  userId: string;
  awarded: boolean;
  error?: string;
  metadata?: Record<string, unknown>;
}

export interface BatchEvaluationResult {
  processedUsers: number;
  awardedBadges: number;
  errors: number;
  results: EvaluationResult[];
}

@Injectable()
export class ScheduledEvaluationService implements OnModuleInit, OnModuleDestroy {
  private isRunning = false;
  private evaluationConfig: ScheduledEvaluationConfig = {
    enabled: true,
    cronExpression: CronExpression.EVERY_HOUR,
    batchSize: SCHEDULED_EVALUATION.DEFAULT_BATCH_SIZE,
    staggerDelayMs: SCHEDULED_EVALUATION.DEFAULT_STAGGER_DELAY_MS,
  };

  constructor(
    @Inject(ACHIEVEMENT_REPOSITORY_PORT)
    private readonly achievementRepository: AchievementRepositoryPort,
    private readonly ruleEngineService: RuleEngineService,
    @InjectPinoLogger(ScheduledEvaluationService.name)
    private readonly logger: PinoLogger,
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT)
    private readonly redisCircuit: RedisCircuitPort,
    @Optional()
    private readonly metrics: MetricsRegistry | undefined,
  ) {}

  onModuleInit(): void {
    this.logger.info({
      event: 'scheduled_evaluation_service_initialized',
      config: this.evaluationConfig,
    });
  }

  onModuleDestroy(): void {
    this.logger.info({
      event: 'scheduled_evaluation_service_shutdown',
    });
  }

  @Cron(CronExpression.EVERY_HOUR)
  async runScheduledEvaluation(): Promise<BatchEvaluationResult> {
    if (!this.evaluationConfig.enabled || this.isRunning) {
      this.logger.debug({
        event: 'scheduled_evaluation_skipped',
        reason: this.isRunning ? 'already_running' : 'disabled',
      });
      return {
        processedUsers: 0,
        awardedBadges: 0,
        errors: 0,
        results: [],
      };
    }

    const lock = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey: SCHEDULED_EVALUATION_LOCK_KEY,
      lockTtlMs: SCHEDULED_EVALUATION_LOCK_TTL_MS,
      job: SCHEDULED_EVALUATION_JOB,
    });
    if (!lock.acquired) {
      this.logger.debug({
        event: 'scheduled_evaluation_skipped_lock',
        reason: lock.reason,
      });
      return {
        processedUsers: 0,
        awardedBadges: 0,
        errors: 0,
        results: [],
      };
    }

    this.isRunning = true;
    const startTime = Date.now();

    try {
      this.logger.info({
        event: 'scheduled_evaluation_started',
      });

      const result = await this.evaluateDeferredBadges();

      const duration = Date.now() - startTime;

      this.logger.info({
        event: 'scheduled_evaluation_completed',
        duration,
        ...result,
      });

      return result;
    } catch (error) {
      this.logger.error({
        event: 'scheduled_evaluation_failed',
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return {
        processedUsers: 0,
        awardedBadges: 0,
        errors: 1,
        results: [],
      };
    } finally {
      this.isRunning = false;
      await this.cache.releaseAdvisoryLock(SCHEDULED_EVALUATION_LOCK_KEY, lock.token);
    }
  }

  async evaluateDeferredBadges(): Promise<BatchEvaluationResult> {
    const deferredBadges = await this.getDeferredBadges();
    const results: EvaluationResult[] = [];
    let awardedBadges = 0;
    let errors = 0;

    this.logger.info({
      event: 'evaluating_deferred_badges',
      badgeCount: deferredBadges.length,
    });

    for (const badge of deferredBadges) {
      try {
        const badgeResults = await this.evaluateBadge(badge);
        awardedBadges += badgeResults.filter((r) => r.awarded).length;
        results.push(...badgeResults);
      } catch (error) {
        errors++;
        this.logger.error({
          event: 'badge_evaluation_failed',
          badgeId: badge.badgeId,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }

      if (this.evaluationConfig.staggerDelayMs > 0) {
        await this.delay(this.evaluationConfig.staggerDelayMs);
      }
    }

    return {
      processedUsers: results.length,
      awardedBadges,
      errors,
      results,
    };
  }

  private async getDeferredBadges(): Promise<BadgeDefinitionRow[]> {
    const allBadges = await this.achievementRepository.getAllActiveBadges();
    return allBadges.filter(
      (badge) => badge.evaluationMode === 'deferred' || badge.evaluationMode === 'both',
    );
  }

  private async evaluateBadge(badge: BadgeDefinitionRow): Promise<EvaluationResult[]> {
    const rules = await this.achievementRepository.getBadgeRules(badge.badgeId);
    const results: EvaluationResult[] = [];
    const batchSize = this.evaluationConfig.batchSize;

    for (const rule of rules) {
      let offset = 0;
      let hasMore = true;

      while (hasMore) {
        const eligibleUsers = await this.resolveEligibleUsers(
          rule,
          badge.badgeId,
          batchSize,
          offset,
        );

        this.logger.debug({
          event: 'eligible_users_resolved',
          ruleId: rule.ruleId,
          badgeId: badge.badgeId,
          eligibleCount: eligibleUsers.length,
          offset,
        });

        if (eligibleUsers.length === 0) {
          break;
        }

        if (eligibleUsers.length < batchSize) {
          hasMore = false;
        }

        for (const userInfo of eligibleUsers) {
          const userId = String(userInfo.userId);
          const hasBadge = await this.achievementRepository.hasBadge(userId, badge.badgeId);

          if (!hasBadge) {
            try {
              await this.ruleEngineService.awardBadge(userId, badge.badgeId, {
                evaluationType: 'scheduled',
                ruleId: rule.ruleId,
                ...userInfo,
              });

              results.push({
                badgeId: badge.badgeId,
                slug: badge.slug,
                userId,
                awarded: true,
              });

              this.logger.info({
                event: 'scheduled_badge_awarded',
                userId,
                badgeId: badge.badgeId,
                slug: badge.slug,
                ruleId: rule.ruleId,
              });
            } catch (error) {
              results.push({
                badgeId: badge.badgeId,
                slug: badge.slug,
                userId,
                awarded: false,
                error: error instanceof Error ? error.message : 'Unknown error',
              });
            }
          }
        }

        offset += batchSize;

        if (this.evaluationConfig.staggerDelayMs > 0) {
          await this.delay(this.evaluationConfig.staggerDelayMs);
        }
      }
    }

    return results;
  }

  private async resolveEligibleUsers(
    rule: BadgeRuleRow,
    badgeId: string,
    limit: number,
    offset: number,
  ): Promise<Array<Record<string, unknown>>> {
    const config = rule.config;
    const ruleType: string = rule.ruleType;

    switch (ruleType) {
      case 'streak': {
        const threshold = typeof config.threshold === 'number' ? config.threshold : 7;
        const users = await this.achievementRepository.getUsersEligibleForStreakBadge(
          threshold,
          badgeId,
          limit,
          offset,
        );
        return users.map((u) => ({ userId: u.userId, streakDays: u.currentStreak }));
      }

      case 'rank':
      case 'rank_period': {
        const maxRank = typeof config.threshold === 'number' ? config.threshold : 100;
        const period = typeof config.period === 'string' ? config.period : 'all';
        const users = await this.achievementRepository.getUsersEligibleForRankBadge(
          maxRank,
          period,
          badgeId,
          limit,
          offset,
        );
        return users.map((u) => ({ userId: u.userId, rank: u.currentRank, period }));
      }

      case 'count': {
        const minQuizzes = typeof config.threshold === 'number' ? config.threshold : 1;
        const users = await this.achievementRepository.getUsersEligibleForQuizCountBadge(
          minQuizzes,
          badgeId,
          limit,
          offset,
        );
        return users.map((u) => ({ userId: u.userId, quizCount: u.quizCount }));
      }

      case 'xp_total': {
        const minXp = typeof config.threshold === 'number' ? config.threshold : 1000;
        const users = await this.achievementRepository.getUsersEligibleForXpBadge(
          minXp,
          badgeId,
          limit,
          offset,
        );
        return users.map((u) => ({ userId: u.userId, xpTotal: u.xpTotal }));
      }

      default:
        this.logger.warn({
          event: 'unsupported_rule_type_for_deferred_evaluation',
          ruleType,
          badgeId,
        });
        return [];
    }
  }

  async reevaluateUserBadges(userId: string): Promise<EvaluationResult[]> {
    this.logger.info({
      event: 'reevaluating_user_badges',
      userId,
    });

    const [allBadges, metrics] = await Promise.all([
      this.achievementRepository.getAllActiveBadges({ includeHidden: true }),
      this.achievementRepository.getUserMetricsForReevaluation(userId),
    ]);

    const badgeIds = allBadges.map((b) => b.badgeId);
    const ownershipMap = await this.achievementRepository.hasBadges(userId, badgeIds);
    const results: EvaluationResult[] = [];

    for (const badge of allBadges) {
      if (ownershipMap[badge.badgeId]) continue;

      try {
        const rules = await this.achievementRepository.getBadgeRules(badge.badgeId);
        if (rules.length === 0) {
          results.push({
            badgeId: badge.badgeId,
            slug: badge.slug,
            userId,
            awarded: false,
          });
          continue;
        }

        const satisfied = rules.every((rule) => this.isRuleSatisfiedByMetrics(rule, metrics));
        if (satisfied) {
          await this.ruleEngineService.awardBadge(userId, badge.badgeId, {
            evaluationType: 'admin_reevaluation',
          });
          results.push({
            badgeId: badge.badgeId,
            slug: badge.slug,
            userId,
            awarded: true,
          });
        } else {
          results.push({
            badgeId: badge.badgeId,
            slug: badge.slug,
            userId,
            awarded: false,
          });
        }
      } catch (error) {
        results.push({
          badgeId: badge.badgeId,
          slug: badge.slug,
          userId,
          awarded: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }

    return results;
  }

  private isRuleSatisfiedByMetrics(
    rule: BadgeRuleRow,
    metrics: {
      streakDays: number;
      xpTotal: number;
      quizCount: number;
      quizzesPassed: number;
      perfectScores: number;
      globalRank: number | null;
      weeklyRank: number | null;
      monthlyRank: number | null;
    },
  ): boolean {
    const config = rule.config;
    const metric = typeof config.metric === 'string' ? config.metric : null;
    const threshold = typeof config.threshold === 'number' ? config.threshold : null;
    const operator = typeof config.operator === 'string' ? config.operator : '>=';
    if (!metric || threshold === null) return false;

    let current: number | null;
    switch (metric) {
      case 'quizzes_completed':
        current = metrics.quizCount;
        break;
      case 'quizzes_passed':
        current = metrics.quizzesPassed;
        break;
      case 'perfect_scores':
        current = metrics.perfectScores;
        break;
      case 'streak_days':
        current = metrics.streakDays;
        break;
      case 'xp_total':
        current = metrics.xpTotal;
        break;
      case 'global_rank':
      case 'current_rank':
        current = metrics.globalRank;
        break;
      case 'period_rank':
        current =
          config.period === 'weekly'
            ? metrics.weeklyRank
            : config.period === 'monthly'
              ? metrics.monthlyRank
              : metrics.globalRank;
        break;
      default:
        return false;
    }

    if (current === null) return false;
    switch (operator) {
      case '>=':
        return current >= threshold;
      case '<=':
        return current <= threshold;
      case '==':
        return current === threshold;
      case '>':
        return current > threshold;
      case '<':
        return current < threshold;
      case '!=':
        return current !== threshold;
      default:
        return false;
    }
  }

  updateConfig(config: Partial<ScheduledEvaluationConfig>): void {
    this.evaluationConfig = { ...this.evaluationConfig, ...config };
    this.logger.info({
      event: 'evaluation_config_updated',
      config: this.evaluationConfig,
    });
  }

  getConfig(): ScheduledEvaluationConfig {
    return { ...this.evaluationConfig };
  }

  isEvaluationRunning(): boolean {
    return this.isRunning;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/**
 * Ranking Period Reset Notification Adapter
 *
 * Subscribes to RankingDomainEventBus for period reset events and notifies
 * affected top-ranked users. Bridges the Ranking domain to the Notification
 * domain for period lifecycle events.
 *
 * Only top-ranked users (rank <= 100) receive notifications to avoid
 * sending bulk notifications to the entire user base.
 */

import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { NotificationChannelService } from '@/modules/notification/infrastructure/adapters/notification-channel.service';

import { RANKING_DOMAIN_EVENT_BUS } from '../../domain/ports/ranking-event-bus.port';
import { RANKING_REPOSITORY_PORT } from '../../domain/ports/ranking-repository.port';
import { RankingPeriod } from '../../domain/types/ranking.types';

import type {
  PeriodResetCompletedEvent,
  PeriodResetInitiatedEvent,
} from '../../domain/events/ranking-domain.events';
import type { RankingDomainEventBusPort } from '../../domain/ports/ranking-event-bus.port';
import type { RankingRepositoryPort } from '../../domain/ports/ranking-repository.port';

type PeriodResetEvent = PeriodResetInitiatedEvent | PeriodResetCompletedEvent;

const MAX_NOTIFIED_TOP_RANK = 100;

@Injectable()
export class RankingPeriodResetNotificationAdapter implements OnModuleInit, OnModuleDestroy {
  private unsubscribe: (() => void) | null = null;

  constructor(
    @Inject(RANKING_DOMAIN_EVENT_BUS)
    private readonly eventBus: RankingDomainEventBusPort,
    private readonly channelService: NotificationChannelService,
    @InjectPinoLogger(RankingPeriodResetNotificationAdapter.name)
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(RANKING_REPOSITORY_PORT)
    private readonly rankingRepository?: RankingRepositoryPort,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.eventBus.subscribe((event) => {
      void this.handleEvent(event);
    });

    this.logger.info({
      event: 'ranking_period_reset_notification_adapter_subscribed',
    });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private async handleEvent(event: unknown): Promise<void> {
    if (!this.isPeriodResetEvent(event)) return;

    try {
      switch (event.eventType) {
        case 'period.reset.initiated':
          this.handleResetInitiated(event);
          break;
        case 'period.reset.completed':
          await this.handleResetCompleted(event);
          break;
      }
    } catch (error) {
      this.logger.error({
        event: 'ranking_period_reset_notification_failed',
        eventType: event.eventType,
        period: event.period,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private isPeriodResetEvent(event: unknown): event is PeriodResetEvent {
    return (
      typeof event === 'object' &&
      event !== null &&
      'eventType' in event &&
      (event.eventType === 'period.reset.initiated' || event.eventType === 'period.reset.completed')
    );
  }

  private handleResetInitiated(event: PeriodResetInitiatedEvent): void {
    const periodLabel = this.formatPeriodLabel(event.period);

    this.logger.info({
      event: 'period_reset_initiated_notification',
      period: event.period,
      periodLabel,
      usersAffected: event.usersAffected,
      resetAt: event.resetAt,
    });
  }

  private async handleResetCompleted(event: PeriodResetCompletedEvent): Promise<void> {
    const periodLabel = this.formatPeriodLabel(event.period);

    if (event.archivedRecords <= 0 || !this.rankingRepository) {
      this.logger.info({
        event: 'period_reset_completed_no_recipients',
        period: event.period,
        periodLabel,
        archivedRecords: event.archivedRecords,
      });
      return;
    }

    const snapshotDate = new Date(
      Date.UTC(
        event.previousPeriodEnd.getUTCFullYear(),
        event.previousPeriodEnd.getUTCMonth(),
        event.previousPeriodEnd.getUTCDate(),
      ),
    );

    const topRanked = await this.rankingRepository.getTopRankedForSnapshot({
      period: event.period,
      snapshotDate,
      limit: MAX_NOTIFIED_TOP_RANK,
    });

    if (topRanked.length === 0) {
      return;
    }

    const isWinnerEligible =
      event.period === RankingPeriod.WEEKLY || event.period === RankingPeriod.MONTHLY;
    const winners = isWinnerEligible ? topRanked.filter((row) => row.rank === 1) : [];
    const winnerIds = new Set(winners.map((row) => row.userId));
    const otherTopIds = topRanked
      .filter((row) => !winnerIds.has(row.userId))
      .map((row) => row.userId);

    for (const winner of winners) {
      await this.channelService.send({
        userId: winner.userId,
        type: 'period_winner',
        title: `${periodLabel} Leaderboard Winner!`,
        body: `Congratulations! You finished #1 in the ${periodLabel.toLowerCase()} leaderboard with ${winner.xp.toLocaleString()} XP.`,
        metadata: {
          period: event.period,
          rank: winner.rank,
          xp: winner.xp,
          newPeriodStart: event.newPeriodStart.toISOString(),
        },
        channels: ['in_app'],
      });
    }

    if (otherTopIds.length > 0) {
      await this.channelService.sendBatch(
        {
          type: event.period === RankingPeriod.WEEKLY ? 'weekly_summary' : 'system_announcement',
          title: `New ${periodLabel} Leaderboard Started`,
          body: `The ${periodLabel.toLowerCase()} leaderboard has reset after your Top ${MAX_NOTIFIED_TOP_RANK} finish. Jump back in to climb the new standings!`,
          metadata: {
            period: event.period,
            archivedRecords: event.archivedRecords,
            newPeriodStart: event.newPeriodStart.toISOString(),
          },
          channels: ['in_app'],
        },
        otherTopIds,
      );
    }

    this.logger.info({
      event: 'period_reset_completed_notifications_dispatched',
      period: event.period,
      periodLabel,
      winnersNotified: winners.length,
      participantsNotified: otherTopIds.length,
    });
  }

  private formatPeriodLabel(period: RankingPeriod): string {
    switch (period) {
      case RankingPeriod.DAILY:
        return 'Daily';
      case RankingPeriod.WEEKLY:
        return 'Weekly';
      case RankingPeriod.MONTHLY:
        return 'Monthly';
      case RankingPeriod.ALL_TIME:
        return 'All-Time';
      default:
        return String(period);
    }
  }
}

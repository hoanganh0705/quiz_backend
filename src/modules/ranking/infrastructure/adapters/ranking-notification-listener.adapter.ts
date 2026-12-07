/**
 * Notification Ranking Listener Adapter
 *
 * Listens to Ranking domain events and triggers notifications via the dedicated
 * RANK_NOTIFICATION_PORT. The Notification module owns the implementation
 * (RankNotificationService) and exports it through the port token, so Ranking
 * does not reach into Notification internals.
 */

import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DEFAULT_RANK_IMPROVEMENT_THRESHOLD } from '@/modules/notification/domain/notification-preference-category';
import {
  NOTIFICATION_PREFERENCES_REPOSITORY_PORT,
  RANK_NOTIFICATION_PORT,
} from '@/modules/notification/domain/ports';

import { RANKING_DOMAIN_EVENT_BUS } from '../../domain/ports/ranking-event-bus.port';

import type {
  NotificationPreferencesRepositoryPort,
  RankNotificationPort,
} from '@/modules/notification/domain/ports';
import type {
  PublishedRankingDomainEvent,
  RankingDomainEventBusPort,
} from '../../domain/ports/ranking-event-bus.port';

@Injectable()
export class RankingNotificationListenerAdapter implements OnModuleInit, OnModuleDestroy {
  private unsubscribe: (() => void) | null = null;

  constructor(
    @Inject(RANK_NOTIFICATION_PORT)
    private readonly rankNotifications: RankNotificationPort,
    @Inject(RANKING_DOMAIN_EVENT_BUS)
    private readonly eventBus: RankingDomainEventBusPort,
    @Inject(NOTIFICATION_PREFERENCES_REPOSITORY_PORT)
    private readonly preferencesRepository: NotificationPreferencesRepositoryPort,
    @InjectPinoLogger(RankingNotificationListenerAdapter.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    this.subscribe();
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  private subscribe(): void {
    this.unsubscribe = this.eventBus.subscribe((event) => {
      void this.handleEvent(event).catch((error: unknown) => {
        this.logger.error({
          event: 'ranking_notification_listener_error',
          eventType: event.eventType,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    });

    this.logger.info({
      event: 'notification_ranking_listener_subscribed',
    });
  }

  private async handleEvent(event: PublishedRankingDomainEvent): Promise<void> {
    switch (event.eventType) {
      case 'rank.changed':
        await this.handleRankChanged(event);
        break;

      case 'ranking.milestone':
        await this.handleRankingMilestone(event);
        break;
    }
  }

  private async handleRankChanged(
    event: Extract<PublishedRankingDomainEvent, { eventType: 'rank.changed' }>,
  ): Promise<void> {
    if (event.previousRank === null) return;

    const improvement = event.previousRank - event.newRank;
    if (improvement <= 0) return;

    try {
      const prefsMap = await this.preferencesRepository.getManyPreferences([event.userId]);
      const prefs = prefsMap.get(event.userId);
      const threshold = prefs?.rankImprovementThreshold ?? DEFAULT_RANK_IMPROVEMENT_THRESHOLD;

      if (improvement >= threshold) {
        await this.rankNotifications.notifyRankImprovement({
          userId: event.userId,
          previousRank: event.previousRank,
          newRank: event.newRank,
          period: event.period,
          improvement,
        });
      }
    } catch (error) {
      this.logger.error({
        event: 'rank_improvement_notification_failed',
        userId: event.userId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  private async handleRankingMilestone(
    event: Extract<PublishedRankingDomainEvent, { eventType: 'ranking.milestone' }>,
  ): Promise<void> {
    try {
      await this.rankNotifications.notifyRankAchievement({
        userId: event.userId,
        rank: event.rank,
        period: event.period,
        milestone: this.mapMilestone(event.milestoneType),
        percentile: event.percentile,
      });
    } catch (error) {
      this.logger.error({
        event: 'rank_milestone_notification_failed',
        userId: event.userId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  private mapMilestone(
    milestone: Extract<
      PublishedRankingDomainEvent,
      { eventType: 'ranking.milestone' }
    >['milestoneType'],
  ): 'top10' | 'top100' | 'top1000' | 'rank1' {
    switch (milestone) {
      case 'TOP_1':
        return 'rank1';
      case 'TOP_10':
      case 'TOP_3':
        return 'top10';
      case 'TOP_50':
      case 'TOP_100':
        return 'top100';
      case 'TOP_1000':
      case 'TOP_10000':
      default:
        return 'top1000';
    }
  }
}

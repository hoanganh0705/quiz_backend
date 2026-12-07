import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { TracingProvider } from '@/core/observability/tracing.provider';

import { BaseDomainEventBus } from '@/common/events/base-domain-event-bus';

import type { BadgeDefinitionRow } from '../ports/achievement-repository.port';
import type { AchievementDomainEvent } from './achievement.events';

export type EventHandler<T extends AchievementDomainEvent = AchievementDomainEvent> = (
  event: T,
) => void | Promise<void>;

export interface EventSubscription {
  unsubscribe: () => void;
}

@Injectable()
export class AchievementDomainEventBus
  extends BaseDomainEventBus<AchievementDomainEvent>
  implements OnModuleDestroy
{
  private readonly typedHandlers = new Map<string, Set<EventHandler>>();
  private readonly globalHandlers = new Set<EventHandler>();
  private readonly pending = new Set<Promise<void>>();

  constructor(
    @InjectPinoLogger(AchievementDomainEventBus.name)
    logger: PinoLogger,
    @Optional()
    @Inject(TracingProvider)
    tracing?: TracingProvider,
  ) {
    super(logger, { logEventName: 'achievement_event_published' }, tracing);
    super.subscribe((event) => this.fanOutDeduplicated(event));
  }

  async onModuleDestroy(): Promise<void> {
    this.clear();
    if (this.pending.size === 0) return;
    await Promise.allSettled(Array.from(this.pending));
    this.pending.clear();
  }

  override subscribe<T extends AchievementDomainEvent>(
    eventType: T['eventType'],
    handler: EventHandler<T>,
  ): EventSubscription;
  override subscribe(handler: EventHandler<AchievementDomainEvent>): () => void;
  override subscribe<T extends AchievementDomainEvent>(
    eventTypeOrHandler: T['eventType'] | EventHandler<AchievementDomainEvent>,
    maybeHandler?: EventHandler<T>,
  ): EventSubscription | (() => void) {
    if (typeof eventTypeOrHandler === 'function') {
      this.globalHandlers.add(eventTypeOrHandler);
      return () => {
        this.globalHandlers.delete(eventTypeOrHandler);
      };
    }

    const eventType = eventTypeOrHandler;
    const handler = maybeHandler as EventHandler;
    let set = this.typedHandlers.get(eventType);
    if (!set) {
      set = new Set();
      this.typedHandlers.set(eventType, set);
    }
    set.add(handler);

    this.logger.debug({
      event: 'event_subscription_created',
      eventType,
    });

    return {
      unsubscribe: () => {
        set.delete(handler);
        this.logger.debug({
          event: 'event_subscription_removed',
          eventType,
        });
      },
    };
  }

  subscribeAll(handler: EventHandler): EventSubscription {
    this.globalHandlers.add(handler);

    this.logger.debug({
      event: 'global_event_subscription_created',
    });

    return {
      unsubscribe: () => {
        this.globalHandlers.delete(handler);
        this.logger.debug({
          event: 'global_event_subscription_removed',
        });
      },
    };
  }

  override clear(): void {
    this.typedHandlers.clear();
    this.globalHandlers.clear();
    this.logger.info({
      event: 'event_bus_cleared',
    });
  }

  emitAchievementAwarded(params: {
    userId: string;
    badgeId: string;
    badge: BadgeDefinitionRow;
    metadata?: Record<string, unknown>;
  }): void {
    this.dispatch({
      eventType: 'achievement.awarded',
      userId: params.userId,
      achievementType: params.badge.category,
      badgeType: params.badge.slug,
      period: params.metadata?.period as string | undefined,
      rank: params.metadata?.rank as number | undefined,
      timestamp: new Date(),
    });
  }

  emitBadgeEarned(params: { userId: string; badgeSlug: string; badgeName: string }): void {
    this.dispatch({
      eventType: 'badge.earned',
      userId: params.userId,
      badgeType: params.badgeSlug,
      awardedAt: new Date(),
    });
  }

  emitBadgeRevoked(params: {
    userId: string;
    badgeId: string;
    badgeSlug: string;
    revokedAt: Date;
    reason: string;
    revokedBy: string;
  }): void {
    this.dispatch({
      eventType: 'badge.revoked',
      userId: params.userId,
      badgeId: params.badgeId,
      badgeType: params.badgeSlug,
      revokedAt: params.revokedAt,
      reason: params.reason,
      revokedBy: params.revokedBy,
    });
  }

  emitBadgeRestored(params: {
    userId: string;
    badgeId: string;
    badgeSlug: string;
    restoredAt: Date;
    restoredBy: string;
  }): void {
    this.dispatch({
      eventType: 'badge.restored',
      userId: params.userId,
      badgeId: params.badgeId,
      badgeType: params.badgeSlug,
      restoredAt: params.restoredAt,
      restoredBy: params.restoredBy,
    });
  }

  emitStreakMilestone(params: { userId: string; streakDays: number }): void {
    this.dispatch({
      eventType: 'streak.milestone',
      userId: params.userId,
      streakDays: params.streakDays,
      timestamp: new Date(),
    });
  }

  emit(event: AchievementDomainEvent): void {
    this.dispatch(event);
  }

  private fanOutDeduplicated(event: AchievementDomainEvent): void {
    const uniqueHandlers = new Set<EventHandler>([
      ...this.globalHandlers,
      ...(this.typedHandlers.get(event.eventType) ?? []),
    ]);

    for (const handler of uniqueHandlers) {
      try {
        const result = handler(event);
        if (result instanceof Promise) {
          const tracked = result
            .catch((error) => {
              this.logger.error({
                event: 'event_handler_error',
                handler: event.eventType,
                eventType: event.eventType,
                error: error instanceof Error ? error.message : 'Unknown error',
              });
            })
            .finally(() => {
              this.pending.delete(tracked);
            });
          this.pending.add(tracked);
        }
      } catch (error) {
        this.logger.error({
          event: 'event_handler_error',
          handler: event.eventType,
          eventType: event.eventType,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  }
}

export const ACHIEVEMENT_DOMAIN_EVENT_BUS = Symbol('ACHIEVEMENT_DOMAIN_EVENT_BUS');

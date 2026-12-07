import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import {
  ReferencedEntityInvalidError,
  ReferencedEntityNotFoundError,
} from '@/common/database/references.types';

import { ACHIEVEMENT_DOMAIN_EVENT_BUS } from '@/modules/achievement/domain/events/achievement-domain.event-bus';

import { COIN_REWARDS } from '../../coin.constants';
import { CoinEventValidationError } from '../../domain/errors/coin-spend.errors';
import { COIN_INGESTION_PORT } from '../../domain/ports/coin-ingestion.port';

import type { AchievementDomainEventBus } from '@/modules/achievement/domain/events/achievement-domain.event-bus';
import type { BadgeEarnedEvent } from '@/modules/achievement/domain/events/achievement.events';
import type { CoinIngestionPort } from '../../domain/ports/coin-ingestion.port';

@Injectable()
export class AchievementCoinListenerAdapter implements OnModuleInit, OnModuleDestroy {
  private subscription: { unsubscribe: () => void } | null = null;

  constructor(
    @Inject(ACHIEVEMENT_DOMAIN_EVENT_BUS)
    private readonly achievementBus: AchievementDomainEventBus,
    @Inject(COIN_INGESTION_PORT)
    private readonly coinIngestion: CoinIngestionPort,
    @InjectPinoLogger(AchievementCoinListenerAdapter.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    this.subscription = this.achievementBus.subscribe(
      'badge.earned',
      this.onBadgeEarned.bind(this),
    );
    this.logger.info({ event: 'achievement_coin_listener_started' });
  }

  onModuleDestroy(): void {
    this.subscription?.unsubscribe();
    this.subscription = null;
  }

  private async onBadgeEarned(event: BadgeEarnedEvent): Promise<void> {
    try {
      await this.coinIngestion.processCoinEvent({
        userId: event.userId,
        source: 'badge',
        amount: COIN_REWARDS.BADGE_REWARD,
        reason: 'BADGE_REWARD',
        referenceId: event.badgeType,
        metadata: {
          badgeType: event.badgeType,
          awardedAt: event.awardedAt.toISOString(),
        },
        applyDailyCap: false,
      });

      this.logger.info({
        event: 'badge_coin_grant_processed',
        userId: event.userId,
        badgeType: event.badgeType,
        amount: COIN_REWARDS.BADGE_REWARD,
      });
    } catch (error) {
      this.logger.error({
        event: 'achievement_coin_listener_error',
        userId: event.userId,
        badgeType: event.badgeType,
        error: error instanceof Error ? error.message : String(error),
      });
      if (
        !(error instanceof CoinEventValidationError) &&
        !(error instanceof ReferencedEntityNotFoundError) &&
        !(error instanceof ReferencedEntityInvalidError)
      ) {
        throw error;
      }
    }
  }
}

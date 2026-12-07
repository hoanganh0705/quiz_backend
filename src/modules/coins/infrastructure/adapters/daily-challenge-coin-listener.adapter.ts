import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import {
  ReferencedEntityInvalidError,
  ReferencedEntityNotFoundError,
} from '@/common/database/references.types';

import { DAILY_CHALLENGE_DOMAIN_EVENT_BUS } from '@/modules/daily-challenge/domain/events/daily-challenge-domain.event-bus';

import { COIN_REWARDS } from '../../coin.constants';
import { CoinEventValidationError } from '../../domain/errors/coin-spend.errors';
import { COIN_INGESTION_PORT } from '../../domain/ports/coin-ingestion.port';

import type { DailyChallengeDomainEventBus } from '@/modules/daily-challenge/domain/events/daily-challenge-domain.event-bus';
import type { DailyChallengeCompletedEvent } from '@/modules/daily-challenge/domain/events/daily-challenge-domain.events';
import type { CoinIngestionPort } from '../../domain/ports/coin-ingestion.port';

@Injectable()
export class DailyChallengeCoinListenerAdapter implements OnModuleInit, OnModuleDestroy {
  private unsubscribe: (() => void) | null = null;

  constructor(
    @Inject(DAILY_CHALLENGE_DOMAIN_EVENT_BUS)
    private readonly dailyChallengeBus: DailyChallengeDomainEventBus,
    @Inject(COIN_INGESTION_PORT)
    private readonly coinIngestion: CoinIngestionPort,
    @InjectPinoLogger(DailyChallengeCoinListenerAdapter.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.dailyChallengeBus.subscribe(this.onCompleted.bind(this));
    this.logger.info({ event: 'daily_challenge_coin_listener_started' });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private async onCompleted(event: DailyChallengeCompletedEvent): Promise<void> {
    try {
      await this.coinIngestion.processCoinEvent({
        userId: event.userId,
        source: 'daily',
        amount: COIN_REWARDS.DAILY_CHALLENGE_REWARD,
        reason: 'DAILY_CHALLENGE_REWARD',
        referenceId: event.challengeId,
        metadata: {
          challengeId: event.challengeId,
          scorePercent: event.scorePercent,
          correctCount: event.correctCount,
          totalQuestions: event.totalQuestions,
          completedAt: event.completedAtIso,
        },
        applyDailyCap: false,
      });

      this.logger.info({
        event: 'daily_challenge_coin_grant_processed',
        userId: event.userId,
        challengeId: event.challengeId,
        amount: COIN_REWARDS.DAILY_CHALLENGE_REWARD,
      });
    } catch (error) {
      this.logger.error({
        event: 'daily_challenge_coin_listener_error',
        userId: event.userId,
        challengeId: event.challengeId,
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

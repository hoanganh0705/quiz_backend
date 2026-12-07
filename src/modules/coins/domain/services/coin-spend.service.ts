import { Inject, Injectable } from '@nestjs/common';

import { sql } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';

import { ReferentialValidatorService } from '@/common/database/referential-validator.service';

import { COIN_ECONOMY_LIMITS, COIN_SPEND_DURATIONS_DAYS } from '../../coin.constants';
import {
  CoinFlairBadgeNotOwnedError,
  CoinSpendValidationError,
  CoinSuppressAlreadyActiveError,
  CoinTipDailyCapExceededError,
  CoinTipSelfNotAllowedError,
  InsufficientCoinsDeferredError,
  InsufficientCoinsError,
} from '../errors/coin-spend.errors';
import { COIN_OUTBOX_PORT } from '../ports/coin-outbox.port';
import { COIN_REPOSITORY_PORT } from '../ports/coin-repository.port';
import { startOfUtcDay } from '../utils/utc-day';
import { CoinMetricsService } from './coin-metrics.service';

import type { DrizzleDB } from '@/core/database/database.module';
import type { CoinOutboxPort } from '../ports/coin-outbox.port';
import type { CoinRepositoryPort, CoinTx } from '../ports/coin-repository.port';
import type { CoinSpendInput, CoinSpendPort, CoinSpendResult } from '../ports/coin-spend.port';

@Injectable()
export class CoinSpendService implements CoinSpendPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(COIN_REPOSITORY_PORT)
    private readonly coinRepository: CoinRepositoryPort,
    @Inject(COIN_OUTBOX_PORT)
    private readonly outbox: CoinOutboxPort,
    private readonly metrics: CoinMetricsService,
    private readonly referentialValidator: ReferentialValidatorService,
    @InjectPinoLogger(CoinSpendService.name)
    private readonly logger: PinoLogger,
  ) {}

  async processSpend(input: CoinSpendInput, now: Date = new Date()): Promise<CoinSpendResult> {
    this.validateInput(input);
    const nowIso = now.toISOString();

    await this.runPreTransactionExistenceChecks(input);

    const referenceType = mapReferenceType(input.category);
    const referenceId = input.referenceId;
    const delta = -input.amount;
    const metadata = input.metadata ?? {};

    let result: Awaited<ReturnType<CoinRepositoryPort['applySpendInTx']>>;
    try {
      result = await this.db.transaction(async (tx) => {
        await this.acquireSpendLocksInTx(tx, input);
        await this.runInTransactionGuards(tx, input, now);

        const outcome = await this.coinRepository.applySpendInTx(tx, {
          userId: input.userId,
          cost: input.amount,
          reason: input.reason,
          referenceType,
          referenceId,
          idempotencyKey: input.idempotencyKey,
          now,
          metadata,
        });

        if (outcome === null) {
          throw new InsufficientCoinsDeferredError(input.userId, input.amount);
        }

        if (!outcome.isReplay) {
          await this.outbox.scheduleCoinEvent(
            {
              eventType: 'coin.spent',
              payload: {
                eventType: 'coin.spent',
                userId: input.userId,
                reason: input.reason,
                amount: delta,
                newBalance: outcome.wallet.balance,
                transactionId: outcome.transactionId,
                balanceAfter: outcome.wallet.balance,
                referenceType,
                referenceId,
                category: input.category,
                metadata,
                ledgerCreatedAt: outcome.createdAt,
                occurredAt: nowIso,
              },
              nowIso,
              idempotencyKey: input.idempotencyKey,
            },
            tx,
          );

          if (input.category === 'tip') {
            await this.creditTipRecipientInTx(tx, input, now, nowIso, metadata);
          }

          if (input.category === 'flair') {
            const userBadgeId =
              typeof input.metadata?.['userBadgeId'] === 'string'
                ? input.metadata['userBadgeId']
                : input.referenceId;
            await this.coinRepository.writeFlairSlotInTx(tx, {
              userId: input.userId,
              userBadgeId,
              coinTransactionId: outcome.transactionId,
              durationDays: COIN_SPEND_DURATIONS_DAYS.PROFILE_FLAIR_SLOT,
            });
          }

          if (input.category === 'suppress') {
            await this.coinRepository.writeQuizSuppressionInTx(tx, {
              userId: input.userId,
              quizId: input.referenceId,
              coinTransactionId: outcome.transactionId,
              durationDays: COIN_SPEND_DURATIONS_DAYS.SUPPRESS_RECOMMENDED,
            });
          }
        }

        return outcome;
      });
    } catch (error) {
      if (error instanceof InsufficientCoinsDeferredError) {
        const wallet = await this.coinRepository.getWallet(input.userId);
        this.metrics.recordInsufficientCoins(input.category);
        throw new InsufficientCoinsError(input.userId, wallet?.balance ?? 0, input.amount);
      }
      throw error;
    }

    this.logger.info({
      event: 'coin_spend_processed',
      userId: input.userId,
      category: input.category,
      reason: input.reason,
      cost: input.amount,
      newBalance: result.wallet.balance,
      transactionId: result.transactionId,
      idempotencyKey: input.idempotencyKey,
      isReplay: Boolean(result.isReplay),
    });

    return {
      userId: input.userId,
      appliedDelta: delta,
      newBalance: result.wallet.balance,
      transactionId: result.transactionId,
    };
  }

  private async runPreTransactionExistenceChecks(input: CoinSpendInput): Promise<void> {
    if (input.category === 'tip') {
      if (input.referenceId === input.userId) {
        throw new CoinTipSelfNotAllowedError(input.userId);
      }
      await this.referentialValidator.assertExists({ kind: 'tip', id: input.referenceId });
    }

    if (input.category === 'suppress') {
      await this.referentialValidator.assertExists({ kind: 'suppress', id: input.referenceId });
    }

    if (input.category === 'flair') {
      const userBadgeId =
        typeof input.metadata?.['userBadgeId'] === 'string'
          ? input.metadata['userBadgeId']
          : input.referenceId;
      await this.referentialValidator.assertExists({ kind: 'flair', id: userBadgeId });
    }
  }

  private async acquireSpendLocksInTx(tx: CoinTx, input: CoinSpendInput): Promise<void> {
    if (typeof this.coinRepository.acquireAdvisoryLockInTx !== 'function') {
      return;
    }

    if (input.category === 'tip') {
      // Lock sender and recipient in canonical sorted order to prevent deadlocks.
      const ordered = [input.userId, input.referenceId].sort();
      for (const userId of ordered) {
        await this.coinRepository.acquireAdvisoryLockInTx(tx, `coin:user:${userId}`);
      }
      return;
    }

    await this.coinRepository.acquireAdvisoryLockInTx(tx, `coin:user:${input.userId}`);
  }

  private async runInTransactionGuards(
    tx: CoinTx,
    input: CoinSpendInput,
    now: Date,
  ): Promise<void> {
    if (input.category === 'tip') {
      const todayMidnight = startOfUtcDay(now);
      const tipCountToday =
        typeof this.coinRepository.getDailyTipCountInTx === 'function'
          ? await this.coinRepository.getDailyTipCountInTx(tx, input.userId, todayMidnight)
          : await this.coinRepository.getDailyTipCount(input.userId, todayMidnight);
      const cap = COIN_ECONOMY_LIMITS.DAILY_TIP_COUNT_CAP;
      if (tipCountToday + 1 > cap) {
        throw new CoinTipDailyCapExceededError(input.userId, tipCountToday, cap);
      }
    }

    if (input.category === 'suppress') {
      const active =
        typeof this.coinRepository.getActiveSuppressionInTx === 'function'
          ? await this.coinRepository.getActiveSuppressionInTx(
              tx,
              input.userId,
              input.referenceId,
              now.toISOString(),
            )
          : await this.coinRepository.getActiveSuppression(
              input.userId,
              input.referenceId,
              now.toISOString(),
            );
      if (active) {
        throw new CoinSuppressAlreadyActiveError(input.userId, input.referenceId, active.expiresAt);
      }
    }

    if (input.category === 'flair') {
      const userBadgeId =
        typeof input.metadata?.['userBadgeId'] === 'string'
          ? input.metadata['userBadgeId']
          : input.referenceId;
      const owns = await this.userBadgeIsOwned(tx, input.userId, userBadgeId);
      if (!owns) {
        throw new CoinFlairBadgeNotOwnedError(input.userId, userBadgeId);
      }
    }
  }

  private async creditTipRecipientInTx(
    tx: CoinTx,
    input: CoinSpendInput,
    now: Date,
    nowIso: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    if (typeof this.coinRepository.applyDeltaInTx !== 'function') {
      return;
    }

    const creditIdempotencyKey = `${input.idempotencyKey}:credit`;
    const recipientMetadata = {
      ...metadata,
      senderUserId: input.userId,
    };

    const credited = await this.coinRepository.applyDeltaInTx(tx, {
      userId: input.referenceId,
      delta: input.amount,
      expectedDelta: input.amount,
      reason: 'TIP_RECEIVED',
      referenceType: 'tip',
      referenceId: input.userId,
      idempotencyKey: creditIdempotencyKey,
      now,
      metadata: recipientMetadata,
    });

    if (!credited.isReplay && credited.appliedDelta > 0) {
      await this.outbox.scheduleCoinEvent(
        {
          eventType: 'coin.added',
          payload: {
            eventType: 'coin.added',
            userId: input.referenceId,
            reason: 'TIP_RECEIVED',
            amount: credited.appliedDelta,
            newBalance: credited.wallet.balance,
            transactionId: credited.transactionId,
            balanceAfter: credited.wallet.balance,
            referenceType: 'tip',
            referenceId: input.userId,
            metadata: recipientMetadata,
            ledgerCreatedAt: credited.createdAt,
            occurredAt: nowIso,
          },
          nowIso,
          idempotencyKey: creditIdempotencyKey,
        },
        tx,
      );
    }
  }

  private async userBadgeIsOwned(
    tx: CoinTx,
    userId: string,
    userBadgeId: string,
  ): Promise<boolean> {
    if (typeof this.coinRepository.userBadgeIsOwnedInTx === 'function') {
      return this.coinRepository.userBadgeIsOwnedInTx(tx, userId, userBadgeId);
    }
    const result = await this.db.execute<{ exists: boolean }>(sql`
      SELECT EXISTS(
        SELECT 1 FROM user_badges
        WHERE user_badge_id = ${userBadgeId}::uuid
          AND user_id = ${userId}::uuid
          AND revoked_at IS NULL
      ) AS "exists"
    `);
    return Boolean(result.rows[0]?.exists);
  }

  private validateInput(input: CoinSpendInput): void {
    if (!input.userId) {
      throw new CoinSpendValidationError('CoinSpendService.processSpend: userId is required');
    }
    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new CoinSpendValidationError(
        `CoinSpendService.processSpend: amount must be a positive integer (got ${input.amount})`,
      );
    }
    if (!input.idempotencyKey) {
      throw new CoinSpendValidationError(
        'CoinSpendService.processSpend: idempotencyKey is required',
      );
    }
    if (!input.referenceId) {
      throw new CoinSpendValidationError('CoinSpendService.processSpend: referenceId is required');
    }
  }
}

function mapReferenceType(
  category: CoinSpendInput['category'],
): 'tip' | 'flair' | 'suppress' | 'admin' {
  return category;
}

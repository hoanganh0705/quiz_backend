import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { ATTEMPT_DOMAIN_EVENT_BUS } from '@/modules/attempt/domain/events/attempt-domain-event-bus.port';
import type { AttemptDomainEventBusPort } from '@/modules/attempt/domain/events/attempt-domain-event-bus.port';
import { AttemptCompletedEvent } from '@/modules/attempt/domain/events/attempt-domain.events';
import {
  INSTANCE_DOMAIN_EVENT_BUS,
  InstanceFinishedEvent,
  PlayerAttemptStartedEvent,
  PlayerXpEarnedEvent,
  PlayerFinishedEvent,
} from '../../domain/events';
import type { InstanceDomainEventBusPort } from '../../domain/events';
import { QUIZ_INSTANCE_REPOSITORY_PORT } from '../ports';
import type { QuizInstanceRepositoryPort } from '../ports';
import { InstanceOptimisticLockError } from '../errors';

/**
 * Subscribes to Attempt domain events to keep instance player & battle state in sync.
 *
 * Handles:
 * - AttemptStartedEvent   → links attemptId, sets player status to 'playing',
 *                           emits PlayerAttemptStartedEvent
 * - AttemptCompletedEvent → links attemptId if needed, sets player status to 'finished',
 *                           emits PlayerFinishedEvent + PlayerXpEarnedEvent, and
 *                           automatically transitions the instance to 'finished' once
 *                           all active (non-disconnected) players have finished.
 *
 * Registered in InstanceModule.onModuleInit.
 */
@Injectable()
export class InstanceAttemptEventBootstrapService implements OnModuleInit, OnModuleDestroy {
  private unsubscribeAttemptStarted: (() => void) | null = null;
  private unsubscribeAttemptCompleted: (() => void) | null = null;

  constructor(
    @Inject(ATTEMPT_DOMAIN_EVENT_BUS)
    private readonly attemptEventBus: AttemptDomainEventBusPort,
    @Inject(INSTANCE_DOMAIN_EVENT_BUS)
    private readonly instanceEventBus: InstanceDomainEventBusPort,
    @Inject(QUIZ_INSTANCE_REPOSITORY_PORT)
    private readonly instanceRepository: QuizInstanceRepositoryPort,
    @InjectPinoLogger(InstanceAttemptEventBootstrapService.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    this.unsubscribeAttemptStarted = this.attemptEventBus.subscribe(
      this.handleAttemptStarted.bind(this),
    );
    this.unsubscribeAttemptCompleted = this.attemptEventBus.subscribe(
      this.handleAttemptCompleted.bind(this),
    );

    this.logger.info({
      event: 'instance_attempt_event_handlers_subscribed',
    });
  }

  onModuleDestroy(): void {
    this.unsubscribeAttemptStarted?.();
    this.unsubscribeAttemptCompleted?.();
    this.unsubscribeAttemptStarted = null;
    this.unsubscribeAttemptCompleted = null;
  }

  private handleAttemptStarted(event: unknown): void {
    if (
      typeof event === 'object' &&
      event !== null &&
      'eventType' in event &&
      (event as Record<string, unknown>).eventType === 'attempt.started' &&
      'contextType' in event &&
      'contextRefId' in event &&
      'attemptId' in event &&
      'userId' in event &&
      'quizVersionId' in event
    ) {
      const e = event as unknown as {
        contextType: string;
        contextRefId: string | null;
        attemptId: string;
        userId: string;
        quizVersionId: string;
      };
      // Support both explicit 'instance' contextType and 'solo' carrying an instance UUID
      // in contextRefId (compatible with Postgres quiz_context_type enum ['solo', 'tournament']).
      if ((e.contextType === 'instance' || e.contextType === 'solo') && e.contextRefId) {
        void this.linkAttemptAndTransitionPlayer(e);
      }
    }
  }

  private handleAttemptCompleted(event: unknown): void {
    if (typeof event !== 'object' || event === null || !('eventType' in event)) return;
    if ((event as Record<string, unknown>).eventType !== 'attempt.completed') return;
    void this.handleAttemptFinished(event as AttemptCompletedEvent);
  }

  private async linkAttemptAndTransitionPlayer(event: {
    contextRefId: string | null;
    userId: string;
    attemptId: string;
    quizVersionId: string;
  }): Promise<void> {
    if (!event.contextRefId) return;
    const instanceId = event.contextRefId;

    try {
      const player = await this.instanceRepository.getPlayer(instanceId, event.userId);
      if (!player || player.status === 'finished') {
        return;
      }

      await this.instanceRepository.linkAttemptToPlayer({
        instanceId,
        userId: event.userId,
        attemptId: event.attemptId,
        status: 'playing',
      });

      const nowIso = new Date().toISOString();

      this.instanceEventBus.emitPlayerAttemptStarted(
        new PlayerAttemptStartedEvent(
          instanceId,
          event.userId,
          event.attemptId,
          event.quizVersionId,
          nowIso,
        ),
      );

      this.logger.debug({
        event: 'instance_player_attempt_started',
        attemptId: event.attemptId,
        userId: event.userId,
        instanceId,
      });
    } catch (error) {
      this.logger.error({
        event: 'instance_player_attempt_start_failed',
        attemptId: event.attemptId,
        userId: event.userId,
        instanceId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async handleAttemptFinished(event: AttemptCompletedEvent): Promise<void> {
    let instanceId: string | undefined;
    try {
      const attempt = await this.instanceRepository.getAttemptContextInfo(event.attemptId);

      if (
        !attempt ||
        !attempt.contextRefId ||
        (attempt.contextType !== 'instance' && attempt.contextType !== 'solo')
      ) {
        return;
      }

      instanceId = attempt.contextRefId;
      const nowIso = new Date().toISOString();

      const player = await this.instanceRepository.getPlayer(instanceId, event.userId);
      if (!player) {
        return;
      }

      if (player.status !== 'finished') {
        await this.instanceRepository.linkAttemptToPlayer({
          instanceId,
          userId: event.userId,
          attemptId: event.attemptId,
          status: 'finished',
        });

        this.instanceEventBus.emitPlayerFinished(
          new PlayerFinishedEvent(instanceId, event.userId, nowIso),
        );

        if (event.xpEarned > 0) {
          this.instanceEventBus.emitPlayerXpEarned(
            new PlayerXpEarnedEvent(
              instanceId,
              event.userId,
              event.xpEarned,
              event.xpEarned,
              nowIso,
            ),
          );
        }

        this.logger.debug({
          event: 'instance_player_finished',
          attemptId: event.attemptId,
          userId: event.userId,
          instanceId,
          xpEarned: event.xpEarned,
        });
      }

      // Check if all active players in this battle have now finished.
      await this.tryAutoFinishInstance(instanceId, nowIso);
    } catch (error) {
      this.logger.error({
        event: 'instance_player_finish_failed',
        attemptId: event.attemptId,
        userId: event.userId,
        instanceId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async tryAutoFinishInstance(instanceId: string, nowIso: string): Promise<void> {
    const instance = await this.instanceRepository.getInstanceById(instanceId);
    if (!instance || instance.status !== 'running') {
      return;
    }

    const players = await this.instanceRepository.listPlayers(instanceId);
    const activePlayers = players.filter((p) => p.status !== 'disconnected');
    if (activePlayers.length === 0 || !activePlayers.every((p) => p.status === 'finished')) {
      return;
    }

    try {
      await this.instanceRepository.updateInstanceStatus({
        instanceId,
        status: 'finished',
        closedAt: nowIso,
        countdownStartedAt: null,
        nowIso,
        expectedVersion: instance.version,
      });

      this.logger.info({
        event: 'instance_auto_finished_all_players_done',
        instanceId,
        playerCount: activePlayers.length,
      });

      this.instanceEventBus.emitInstanceFinished?.(
        new InstanceFinishedEvent(instanceId, 'all_players_finished', nowIso, instance.hostUserId),
      );
    } catch (error) {
      if (error instanceof InstanceOptimisticLockError) {
        return;
      }
      throw error;
    }
  }
}

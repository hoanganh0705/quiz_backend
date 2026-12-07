/**
 * Session Invalidation Bus
 *
 * Cross-instance pub/sub for session-revocation events.
 *
 * Why this exists
 * ---------------
 * When an instance revokes a session (e.g. via the "sign out other
 * devices" flow), it writes `revoked_at` to the database. Other
 * instances only learn about the revocation when they next look up
 * the session in the database. In a multi-instance deployment this
 * creates a window during which a user connected to instance B can
 * still use a session that instance A has just revoked.
 *
 * To close that window, the auth service publishes a revocation
 * event on a Redis pub/sub channel. Every instance — including the
 * one that originated the revocation — subscribes to the channel
 * and pushes the revoked identifier into a local in-memory
 * deny-list. The read path consults the deny-list before hitting
 * the database, so a revoked session is rejected immediately on
 * every instance.
 *
 * Event shape
 * -----------
 * Each event carries a `kind` discriminator and the identifier
 * (session id, jti, or refresh-token hash) that should be denied
 * for the next few minutes. The deny-list entry expires
 * automatically (TTL = SESSION_INVALIDATION_TTL_MS); after that,
 * the database is again the source of truth.
 */

import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { jwtConfig, sessionsConfig, type JwtConfig, type SessionsConfig } from '@/core/config';

import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';
import {
  PUBSUB_PROVIDER,
  type PubSubProvider,
  type PubSubSubscriber,
} from '@/common/ports/pubsub.provider';

const DEFAULT_SESSION_INVALIDATION_TTL_MS = 15 * 60 * 1000;
const MIN_SESSION_INVALIDATION_TTL_MS = 60 * 1000;
const SESSION_INVALIDATION_REPLAY_LIMIT = 100;

export type SessionInvalidationKind = 'session' | 'jti' | 'refresh_token_hash' | 'all_for_user';

export type SessionInvalidationEvent = {
  kind: SessionInvalidationKind;
  identifier: string;
  sessionId?: string;
  jti?: string;
  refreshTokenHash?: string;
  reason?: string;
  emittedAtMs: number;
};

export type SessionInvalidationHandler = (event: SessionInvalidationEvent) => void;

@Injectable()
export class SessionInvalidationBus implements OnModuleInit, OnModuleDestroy {
  private readonly channel: string;
  private readonly replayKey: string;
  private subscriber: PubSubSubscriber | null = null;
  private readonly handlers = new Set<SessionInvalidationHandler>();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    @Inject(PUBSUB_PROVIDER)
    private readonly pubSub: PubSubProvider,
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @Inject(sessionsConfig.KEY)
    private readonly sessions: SessionsConfig,
    @InjectPinoLogger(SessionInvalidationBus.name)
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(jwtConfig.KEY)
    private readonly jwt?: JwtConfig,
  ) {
    this.channel = this.sessions.authSessionInvalidationChannel;
    this.replayKey = `${this.channel}:replay`;
  }

  async replayRecent(
    limit = SESSION_INVALIDATION_REPLAY_LIMIT,
  ): Promise<SessionInvalidationEvent[]> {
    const clampedLimit = Math.max(1, Math.min(limit, SESSION_INVALIDATION_REPLAY_LIMIT));
    try {
      const items = await this.cache.lrangeJson<SessionInvalidationEvent>(
        this.replayKey,
        -clampedLimit,
        -1,
      );
      return items;
    } catch (error) {
      this.logger.warn({
        event: 'session_invalidation_replay_read_failed',
        message: error instanceof Error ? error.message : 'unknown',
      });
      return [];
    }
  }

  async replayAndDispatch(limit = SESSION_INVALIDATION_REPLAY_LIMIT): Promise<void> {
    const events = await this.replayRecent(limit);
    for (const event of events) {
      for (const handler of this.handlers) {
        try {
          handler(event);
        } catch (error) {
          this.logger.error({
            event: 'session_invalidation_replay_handler_error',
            message: error instanceof Error ? error.message : 'unknown',
          });
        }
      }
    }
  }

  async onModuleInit(): Promise<void> {
    await this.connect();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    await this.closeSubscriber();
  }

  private async closeSubscriber(): Promise<void> {
    if (!this.subscriber) return;
    const prev = this.subscriber;
    this.subscriber = null;
    try {
      await prev.unsubscribe(this.channel);
    } catch {
      // best-effort
    }
    try {
      await prev.quit();
    } catch {
      // best-effort
    }
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;

    await this.closeSubscriber();

    try {
      const subscriber = this.pubSub.createSubscriber();
      this.subscriber = subscriber;

      subscriber.on('error', (error) => {
        if (this.stopped || this.subscriber !== subscriber) return;
        this.logger.error({
          event: 'session_invalidation_subscriber_error',
          message: error.message,
        });
        this.scheduleReconnect();
      });

      subscriber.on('end', () => {
        if (this.stopped || this.subscriber !== subscriber) return;
        this.scheduleReconnect();
      });

      await subscriber.subscribe(this.channel);
      subscriber.on('message', (channel, raw) => {
        if (channel !== this.channel) return;
        this.handleMessage(raw);
      });

      this.reconnectAttempts = 0;
      this.logger.info({
        event: 'session_invalidation_bus_subscribed',
        channel: this.channel,
      });

      await this.replayAndDispatch();
    } catch (error) {
      this.logger.error({
        event: 'session_invalidation_bus_subscribe_failed',
        message: error instanceof Error ? error.message : 'unknown',
      });
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    if (this.reconnectTimer !== null) return;
    this.reconnectAttempts += 1;
    const delaySeconds = Math.min(60, 2 ** Math.min(this.reconnectAttempts - 1, 5));
    const delayMs = delaySeconds * 1000;
    this.logger.warn({
      event: 'session_invalidation_bus_reconnect_scheduled',
      delayMs,
      attempt: this.reconnectAttempts,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delayMs);
    if (typeof this.reconnectTimer.unref === 'function') {
      this.reconnectTimer.unref();
    }
  }

  private handleMessage(raw: string): void {
    let parsed: SessionInvalidationEvent;
    try {
      parsed = JSON.parse(raw) as SessionInvalidationEvent;
    } catch (error) {
      this.logger.warn({
        event: 'session_invalidation_malformed_message',
        message: error instanceof Error ? error.message : 'unknown',
      });
      return;
    }

    for (const handler of this.handlers) {
      try {
        handler(parsed);
      } catch (error) {
        this.logger.error({
          event: 'session_invalidation_handler_error',
          message: error instanceof Error ? error.message : 'unknown',
        });
      }
    }
  }

  onInvalidation(handler: SessionInvalidationHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  /**
   * Persist the event once into the bounded Redis replay list (publisher-side,
   * avoiding N-way write amplification across replicas and preserving events
   * even when 0 subscribers are connected) and broadcast on the pub/sub channel.
   */
  async publish(event: Omit<SessionInvalidationEvent, 'emittedAtMs'>): Promise<number> {
    const fullEvent: SessionInvalidationEvent = {
      ...event,
      emittedAtMs: Date.now(),
    };

    try {
      await this.cache.rpushJson(this.replayKey, fullEvent);
      await this.cache.trimList(this.replayKey, -SESSION_INVALIDATION_REPLAY_LIMIT, -1);
      await this.cache.expire(this.replayKey, Math.ceil(this.denyListTtlMs / 1000));
    } catch (error) {
      this.logger.warn({
        event: 'session_invalidation_replay_write_failed',
        message: error instanceof Error ? error.message : 'unknown',
      });
    }

    try {
      return await this.pubSub.publish(this.channel, fullEvent);
    } catch (error) {
      this.logger.error({
        event: 'session_invalidation_publish_failed',
        kind: fullEvent.kind,
        message: error instanceof Error ? error.message : 'unknown',
      });
      return 0;
    }
  }

  /**
   * Deny-list retention window synchronized with the configured JWT access-token
   * lifetime so revoked sessions remain denied for the full token validity span.
   */
  get denyListTtlMs(): number {
    const configuredSeconds = this.jwt?.accessExpiresInSeconds;
    if (
      typeof configuredSeconds === 'number' &&
      Number.isFinite(configuredSeconds) &&
      configuredSeconds > 0
    ) {
      return Math.max(MIN_SESSION_INVALIDATION_TTL_MS, configuredSeconds * 1_000);
    }
    return DEFAULT_SESSION_INVALIDATION_TTL_MS;
  }
}

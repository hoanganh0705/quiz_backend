import { Inject, Injectable, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { and, eq, inArray, isNotNull, isNull, lte, type SQL } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { outboxEvents } from '@/core/database/schema';

import { correlationIdStorage, createCorrelationId } from '@/common/interceptors/correlation-id';
import {
  BaseOutboxProcessor,
  computeNextAttemptIso,
  type BaseOutboxRow,
} from '@/common/outbox/base-outbox-processor';

import { AUTH_SECURITY_NOTIFICATION_PORT } from '@/modules/notification/domain/ports/notification-ports';

import { SecurityConfig } from '../../config/security.config';
import { AuthAuditLogService } from '../audit/auth-audit-log.service';

import { AUTH_OUTBOX_AGGREGATE_TYPES } from './auth-outbox.contracts';

import type { DrizzleDB } from '@/core/database/database.module';
import type { AuthSecurityNotificationPort } from '@/modules/notification/domain/ports/notification-ports';

const AUTH_OUTBOX_BATCH_SIZE = 100;
const DEFAULT_MAX_RETRIES = 8;
const DEFAULT_BASE_DELAY_SECONDS = 30;

type OutboxEventRow = BaseOutboxRow & {
  userId?: string | null;
  ipAddress?: string | null;
  revokedByIp?: string | null;
  revokedSessionCount?: number;
  provider?: string;
  sessionId?: string;
};

@Injectable()
export class OutboxProcessorService extends BaseOutboxProcessor<OutboxEventRow> {
  protected readonly batchSize = AUTH_OUTBOX_BATCH_SIZE;
  protected readonly logPrefix = 'auth';

  protected get maxRetries(): number {
    return this.securityConfig?.outboxMaxRetries ?? DEFAULT_MAX_RETRIES;
  }

  protected get baseDelaySeconds(): number {
    return this.securityConfig?.outboxBaseDelaySeconds ?? DEFAULT_BASE_DELAY_SECONDS;
  }

  protected readonly aggregateType = 'auth';

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly authAuditLogService: AuthAuditLogService,
    @Inject(AUTH_SECURITY_NOTIFICATION_PORT)
    private readonly authSecurityNotificationService: AuthSecurityNotificationPort,
    @InjectPinoLogger(OutboxProcessorService.name) private readonly logger: PinoLogger,
    @Optional() private readonly securityConfig?: SecurityConfig,
  ) {
    super();
  }

  protected override buildPendingWhere(nowIso: string): SQL {
    return and(
      inArray(outboxEvents.aggregateType, [...AUTH_OUTBOX_AGGREGATE_TYPES]),
      isNull(outboxEvents.processedAt),
      isNull(outboxEvents.failedAt),
      lte(outboxEvents.nextAttemptAt, nowIso),
    )!;
  }

  protected override buildDlqWhere(): SQL {
    return and(
      inArray(outboxEvents.aggregateType, [...AUTH_OUTBOX_AGGREGATE_TYPES]),
      isNull(outboxEvents.processedAt),
      isNotNull(outboxEvents.failedAt),
      isNotNull(outboxEvents.dlqReason),
    )!;
  }

  async processPendingEvents(): Promise<void> {
    const result = await this.runProcessPendingEvents(this.db);
    this.logger.info({
      event: 'auth_outbox_processor_completed',
      processedCount: result.processed,
      failedCount: result.failed,
      idempotencyConflicts: result.idempotencyConflicts,
      movedToDlq: result.movedToDlq,
      scannedCount: result.scanned,
    });
  }

  /**
   * DLQ monitor: scan the outbox for auth events moved to the dead-letter
   * queue (`failedAt IS NOT NULL AND dlqReason IS NOT NULL`) and emit a
   * high-severity alert. Runs every five minutes.
   */
  @Cron('*/5 * * * *')
  async monitorDeadLetterQueue(): Promise<void> {
    const count = await this.runMonitorDeadLetterQueue(this.db);
    if (count > 0) {
      this.logger.error({
        event: 'auth_outbox_dlq_alert',
        totalDlqEvents: count,
      });
    }
  }

  protected override async handleFailure(
    _db: DrizzleDB,
    row: OutboxEventRow,
    error: unknown,
    nowIso: string,
  ): Promise<'retried' | 'dlq'> {
    const nextAttemptCount = (row.attemptCount ?? 0) + 1;
    const lastError = error instanceof Error ? error.message : 'Unknown error';
    const retriesExhausted = nextAttemptCount >= this.maxRetries;

    const updateValues: Record<string, unknown> = retriesExhausted
      ? {
          attemptCount: nextAttemptCount,
          lastAttemptAt: nowIso,
          nextAttemptAt: nowIso,
          lastError,
          failedAt: nowIso,
          dlqReason: `exhausted_retries:${lastError}`,
        }
      : {
          attemptCount: nextAttemptCount,
          lastAttemptAt: nowIso,
          nextAttemptAt: computeNextAttemptIso(nextAttemptCount, nowIso, this.baseDelaySeconds),
          lastError,
        };

    await _db
      .update(outboxEvents)
      .set(updateValues)
      .where(and(eq(outboxEvents.eventId, row.eventId), isNull(outboxEvents.processedAt)));

    if (retriesExhausted) {
      this.logger.error({
        event: 'auth_outbox_event_exhausted_retries',
        outboxEventId: row.eventId,
        aggregateType: row.aggregateType,
        eventType: row.eventType,
        attemptCount: nextAttemptCount,
        dlqReason: updateValues['dlqReason'] as string,
        message: lastError,
      });
    } else {
      this.logger.warn({
        event: 'auth_outbox_event_retry_scheduled',
        outboxEventId: row.eventId,
        aggregateType: row.aggregateType,
        eventType: row.eventType,
        attemptCount: nextAttemptCount,
        nextAttemptAt: updateValues['nextAttemptAt'] as string,
        message: lastError,
      });
    }

    return retriesExhausted ? 'dlq' : 'retried';
  }

  protected async dispatch(row: OutboxEventRow): Promise<void> {
    const userId = this.readString(row.payload['userId']);
    const ipAddress =
      this.readOptionalString(row.payload['ipAddress']) ??
      this.readOptionalString(row.payload['revokedByIp']);
    const correlationId = row.correlationId ?? createCorrelationId();

    let captured: unknown;
    await new Promise<void>((resolve) => {
      correlationIdStorage.run({ correlationId }, async () => {
        try {
          switch (`${row.aggregateType}:${row.eventType}`) {
            case 'password_reset:password_reset_completed':
            case 'password_reset:password_reset_requested':
            case 'account:account_deleted':
            case 'account:password_changed':
            case 'session:session_revoked':
            case 'session:all_other_sessions_revoked':
            case 'oauth_account:oauth_account_created':
            case 'oauth_account:oauth_account_linked':
            case 'oauth_account:oauth_account_unlinked':
            case 'oauth_login:oauth_login':
            case 'oauth_login:oauth_login_failed': {
              await this.authAuditLogService.record({
                eventType: row.eventType,
                userId: userId ?? undefined,
                ipAddress,
                metadata: {
                  aggregateType: row.aggregateType,
                  ...row.payload,
                },
                createdAt: new Date().toISOString(),
              });
              await this.sendSecurityNotification(row, userId, ipAddress);
              resolve();
              return;
            }
            default:
              captured = new Error(
                `Unsupported outbox event dispatcher key: ${row.aggregateType}:${row.eventType}`,
              );
              resolve();
              return;
          }
        } catch (err) {
          captured = err;
          resolve();
        }
      });
    });
    if (captured !== undefined) {
      const reason = captured instanceof Error ? captured.message : JSON.stringify(captured);
      throw new Error(reason);
    }
  }

  protected override onIdempotencyConflict(row: OutboxEventRow): void {
    this.logger.debug({
      event: 'auth_outbox_event_skipped_idempotent',
      outboxEventId: row.eventId,
      aggregateType: row.aggregateType,
      eventType: row.eventType,
    });
  }

  private readString(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  private readOptionalString(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  private async sendSecurityNotification(
    event: OutboxEventRow,
    userId: string | null,
    ipAddress: string | null,
  ): Promise<void> {
    if (!userId) return;

    try {
      switch (`${event.aggregateType}:${event.eventType}`) {
        case 'account:password_changed':
          await this.authSecurityNotificationService.notifyPasswordChanged({ userId, ipAddress });
          break;

        case 'password_reset:password_reset_requested':
          await this.authSecurityNotificationService.notifyPasswordResetRequested({
            userId,
            ipAddress,
          });
          break;

        case 'password_reset:password_reset_completed':
          await this.authSecurityNotificationService.notifyPasswordResetCompleted({
            userId,
            ipAddress,
          });
          break;

        case 'account:account_deleted':
          await this.authSecurityNotificationService.notifyAccountDeleted({ userId, ipAddress });
          break;

        case 'session:session_revoked': {
          const sessionId = this.readString(event.payload['sessionId']) ?? 'unknown';
          await this.authSecurityNotificationService.notifySessionRevoked({
            userId,
            sessionId,
            ipAddress,
          });
          break;
        }

        case 'session:all_other_sessions_revoked': {
          const count =
            typeof event.payload['revokedSessionCount'] === 'number'
              ? event.payload['revokedSessionCount']
              : 0;
          await this.authSecurityNotificationService.notifyAllSessionsRevoked({
            userId,
            revokedSessionCount: count,
            ipAddress,
          });
          break;
        }

        case 'oauth_account:oauth_account_linked':
        case 'oauth_account:oauth_account_created': {
          const provider = this.readString(event.payload['provider']) ?? 'unknown';
          await this.authSecurityNotificationService.notifyOAuthLinked({ userId, provider });
          break;
        }

        case 'oauth_account:oauth_account_unlinked': {
          const provider = this.readString(event.payload['provider']) ?? 'unknown';
          await this.authSecurityNotificationService.notifyOAuthUnlinked({ userId, provider });
          break;
        }
      }
    } catch (error) {
      this.logger.error({
        event: 'auth_security_notification_failed',
        aggregateType: event.aggregateType,
        eventType: event.eventType,
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

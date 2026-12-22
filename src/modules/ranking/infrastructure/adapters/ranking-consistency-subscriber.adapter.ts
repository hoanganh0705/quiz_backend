/**
 * Ranking Consistency Check Subscriber
 *
 * Subscribes to internal ranking domain events and handles consistency check results.
 * Logs at appropriate severity levels and records high-severity consistency alerts
 * into the platform audit log for admin visibility.
 */

import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { AuditLogService } from '@/common/audit/audit-log.service';
import { getCorrelationId } from '@/common/interceptors/correlation-id';

import { RANKING_DOMAIN_EVENT_BUS } from '../../domain/ports/ranking-event-bus.port';

import type { ConsistencyCheckEvent } from '../../domain/events/ranking-domain.events';
import type { RankingDomainEventBusPort } from '../../domain/ports/ranking-event-bus.port';

interface ConsistencyAlertEvent {
  readonly eventType: 'consistency.alert';
  readonly issueCount: number;
  readonly issueType: string;
  readonly severity: 'medium' | 'high' | 'critical';
  readonly timestamp: Date;
  readonly correlationId: string | undefined;
}

@Injectable()
export class RankingConsistencySubscriber implements OnModuleInit, OnModuleDestroy {
  private unsubscribe: (() => void) | null = null;

  constructor(
    @Inject(RANKING_DOMAIN_EVENT_BUS)
    private readonly eventBus: RankingDomainEventBusPort,
    @InjectPinoLogger(RankingConsistencySubscriber.name)
    private readonly logger: PinoLogger,
    @Optional()
    private readonly auditLog?: AuditLogService,
  ) {}

  onModuleInit(): void {
    this.startListening();
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  private startListening(): void {
    this.unsubscribe = this.eventBus.subscribe((event) => {
      if (event.eventType === 'consistency.check') {
        void this.handleConsistencyCheck(event);
      }
    });

    this.logger.info({
      event: 'consistency_subscriber_subscribed',
    });
  }

  private async handleConsistencyCheck(event: ConsistencyCheckEvent): Promise<void> {
    if (event.issuesFound === 0) {
      this.logger.debug({
        event: 'consistency_check_passed',
        issuesFound: event.issuesFound,
        issuesFixed: event.issuesFixed,
      });
      return;
    }

    const correlationId = getCorrelationId();

    if (event.issuesFound === 1) {
      this.logger.warn({
        event: 'consistency_issue_detected',
        issueCount: event.issuesFound,
        issuesFixed: event.issuesFixed,
        correlationId,
      });
      return;
    }

    this.logger.error({
      event: 'consistency_check_xp_mismatch',
      issueCount: event.issuesFound,
      issuesFixed: event.issuesFixed,
      severity: 'high',
      correlationId,
    });

    await this.emitAlert({
      eventType: 'consistency.alert',
      issueCount: event.issuesFound,
      issueType: 'xp_mismatch',
      severity: 'high',
      timestamp: event.timestamp,
      correlationId,
    });
  }

  private async emitAlert(alert: ConsistencyAlertEvent): Promise<void> {
    this.logger.error({
      event: 'consistency_alert_emitted',
      ...alert,
    });

    if (!this.auditLog) {
      return;
    }

    try {
      await this.auditLog.record({
        eventType: 'ranking.consistency.alert',
        domain: 'ranking',
        action: 'consistency_alert_emitted',
        actorId: 'system',
        metadata: {
          issueCount: alert.issueCount,
          issueType: alert.issueType,
          severity: alert.severity,
          correlationId: alert.correlationId ?? null,
          occurredAt: alert.timestamp.toISOString(),
        },
      });
    } catch (error) {
      this.logger.error({
        event: 'consistency_alert_audit_persist_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

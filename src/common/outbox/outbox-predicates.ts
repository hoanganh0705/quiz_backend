import { and, eq, gt, isNotNull, isNull, lte, type SQL } from 'drizzle-orm';
import { outboxEvents } from '@/core/database/schema';

/**
 * Authoritative lifecycle predicates for `outbox_events`.
 *
 * Shared by `BaseOutboxProcessor` (runtime polling / DLQ monitoring) and
 * `src/commands/outbox.command.ts` (operator recovery CLI) so both layers
 * always agree on what constitutes a live, retry-pending, DLQ, or processed row.
 */

export const outboxLiveWhere = (nowIso: string, aggregateType?: string, extra?: SQL): SQL => {
  const clauses: SQL[] = [
    isNull(outboxEvents.processedAt),
    isNull(outboxEvents.failedAt),
    lte(outboxEvents.nextAttemptAt, nowIso),
  ];
  if (aggregateType !== undefined) {
    clauses.unshift(eq(outboxEvents.aggregateType, aggregateType));
  }
  if (extra !== undefined) {
    clauses.push(extra);
  }
  return and(...clauses)!;
};

export const outboxPendingWhere = (nowIso: string, aggregateType?: string): SQL => {
  const clauses: SQL[] = [
    isNull(outboxEvents.processedAt),
    isNull(outboxEvents.failedAt),
    gt(outboxEvents.nextAttemptAt, nowIso),
  ];
  if (aggregateType !== undefined) {
    clauses.unshift(eq(outboxEvents.aggregateType, aggregateType));
  }
  return and(...clauses)!;
};

export const outboxDlqWhere = (aggregateType?: string): SQL => {
  const clauses: SQL[] = [
    isNull(outboxEvents.processedAt),
    isNotNull(outboxEvents.failedAt),
    isNotNull(outboxEvents.dlqReason),
  ];
  if (aggregateType !== undefined) {
    clauses.unshift(eq(outboxEvents.aggregateType, aggregateType));
  }
  return and(...clauses)!;
};

export const outboxProcessedWhere = (aggregateType?: string): SQL => {
  if (aggregateType !== undefined) {
    return and(eq(outboxEvents.aggregateType, aggregateType), isNotNull(outboxEvents.processedAt))!;
  }
  return isNotNull(outboxEvents.processedAt);
};

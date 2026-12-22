import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, ilike, lte, sql } from 'drizzle-orm';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import { authAuditLogs } from '@/core/database/schema';

import { escapeLikePattern } from '@/common/utils/sql.util';

import type { DrizzleDB } from '@/core/database/database.module';
import type { AdminAuditSearchQueryDto } from '../dto/admin-audit-search-query.dto';
import type { AdminAuditRowDto } from '../dto/admin-audit-row.dto';

const MAX_EXPORT_ROWS = 5000;
const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;

const mapAuditRow = (r: {
  auditLogId: string;
  userId: string | null;
  eventType: string;
  ipAddress: string | null;
  metadata: unknown;
  createdAt: string;
}): AdminAuditRowDto => ({
  auditLogId: r.auditLogId,
  userId: r.userId,
  eventType: r.eventType,
  ipAddress: r.ipAddress,
  metadata: (r.metadata as Record<string, unknown> | null) ?? {},
  createdAt: r.createdAt,
  domain: stringField(r.metadata, 'domain'),
  action: stringField(r.metadata, 'action'),
  actorId: stringField(r.metadata, 'actorId'),
  subjectUserId: stringField(r.metadata, 'subjectUserId'),
});

export function formatAuditRowsAsCsv(rows: readonly AdminAuditRowDto[]): string {
  const headers = [
    'auditLogId',
    'createdAt',
    'eventType',
    'domain',
    'action',
    'actorId',
    'subjectUserId',
    'userId',
    'ipAddress',
    'metadata',
  ];

  const escapeCell = (raw: unknown): string => {
    const str =
      raw === null || raw === undefined
        ? ''
        : typeof raw === 'string' ||
            typeof raw === 'number' ||
            typeof raw === 'boolean' ||
            typeof raw === 'bigint'
          ? String(raw)
          : JSON.stringify(raw);
    const safe = CSV_FORMULA_PREFIX.test(str) ? `'${str}` : str;
    if (/[",\n\r]/.test(safe)) {
      return `"${safe.replaceAll('"', '""')}"`;
    }
    return safe;
  };

  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.auditLogId,
        row.createdAt,
        row.eventType,
        row.domain,
        row.action,
        row.actorId,
        row.subjectUserId,
        row.userId,
        row.ipAddress,
        row.metadata,
      ]
        .map(escapeCell)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

@Injectable()
export class AdminAuditSearchService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findById(auditLogId: string): Promise<AdminAuditRowDto | null> {
    const [row] = await this.db
      .select({
        auditLogId: authAuditLogs.auditLogId,
        userId: authAuditLogs.userId,
        eventType: authAuditLogs.eventType,
        ipAddress: authAuditLogs.ipAddress,
        metadata: authAuditLogs.metadata,
        createdAt: authAuditLogs.createdAt,
      })
      .from(authAuditLogs)
      .where(eq(authAuditLogs.auditLogId, auditLogId))
      .limit(1);

    return row ? mapAuditRow(row) : null;
  }

  async search(query: AdminAuditSearchQueryDto): Promise<{
    items: AdminAuditRowDto[];
    page: number;
    limit: number;
    total: number;
  }> {
    const limit = Math.min(query.limit ?? 50, 100);
    const page = Math.max(query.page ?? 1, 1);
    const offset = (page - 1) * limit;

    const conditions = buildConditions(query);

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          auditLogId: authAuditLogs.auditLogId,
          userId: authAuditLogs.userId,
          eventType: authAuditLogs.eventType,
          ipAddress: authAuditLogs.ipAddress,
          metadata: authAuditLogs.metadata,
          createdAt: authAuditLogs.createdAt,
        })
        .from(authAuditLogs)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(authAuditLogs.createdAt))
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(authAuditLogs)
        .where(conditions.length > 0 ? and(...conditions) : undefined),
    ]);

    return { items: rows.map(mapAuditRow), page, limit, total: Number(total) };
  }

  async exportRows(query: AdminAuditSearchQueryDto): Promise<AdminAuditRowDto[]> {
    const conditions = buildConditions(query);
    const rows = await this.db
      .select({
        auditLogId: authAuditLogs.auditLogId,
        userId: authAuditLogs.userId,
        eventType: authAuditLogs.eventType,
        ipAddress: authAuditLogs.ipAddress,
        metadata: authAuditLogs.metadata,
        createdAt: authAuditLogs.createdAt,
      })
      .from(authAuditLogs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(authAuditLogs.createdAt))
      .limit(MAX_EXPORT_ROWS);

    return rows.map(mapAuditRow);
  }
}

const buildConditions = (query: AdminAuditSearchQueryDto) => {
  const conditions: Array<ReturnType<typeof eq>> = [];
  if (query.eventType) {
    conditions.push(ilike(authAuditLogs.eventType, `%${escapeLikePattern(query.eventType)}%`));
  }
  if (query.userId) {
    conditions.push(eq(authAuditLogs.userId, query.userId));
  }
  if (query.from) {
    conditions.push(gte(authAuditLogs.createdAt, query.from));
  }
  if (query.to) {
    conditions.push(lte(authAuditLogs.createdAt, query.to));
  }
  // Domain / action / actorId live in `metadata`, so we filter
  // with JSONB containment (`@>`) which uses the GIN index
  // when present and is correct regardless of the surrounding
  // JSON shape.
  if (query.domain) {
    conditions.push(
      sql`${authAuditLogs.metadata} @> ${JSON.stringify({ domain: query.domain })}::jsonb`,
    );
  }
  if (query.action) {
    conditions.push(
      sql`${authAuditLogs.metadata} @> ${JSON.stringify({ action: query.action })}::jsonb`,
    );
  }
  if (query.actorId) {
    conditions.push(
      sql`${authAuditLogs.metadata} @> ${JSON.stringify({ actorId: query.actorId })}::jsonb`,
    );
  }
  return conditions;
};

const stringField = (metadata: unknown, key: string): string | null => {
  if (metadata === null || typeof metadata !== 'object') return null;
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
};

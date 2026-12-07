import { parseCommentCursor, serializeCommentCursor } from './comment-cursor.mapper';

import type { ReportCursor } from '../domain/types';

export type { ReportCursor };

export function parseReportCursor(raw: string): ReportCursor {
  return parseCommentCursor(raw);
}

export function serializeReportCursor(cursor: ReportCursor | null): string | null {
  return serializeCommentCursor(cursor);
}

import { BadRequestException } from '@nestjs/common';

import { decodeBase64JsonCursor, isIsoDateString } from '@/common/utils/cursor.util';
import { isObjectRecord } from '@/common/utils/object.util';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeInstanceCursor(cursor: string): { createdAt: string; instanceId: string } {
  const decoded = decodeBase64JsonCursor<Record<string, unknown>>(cursor);

  if (
    !isObjectRecord(decoded) ||
    !isIsoDateString(decoded.createdAt) ||
    typeof decoded.instanceId !== 'string' ||
    !UUID_REGEX.test(decoded.instanceId)
  ) {
    throw new BadRequestException('Invalid cursor');
  }

  return { createdAt: decoded.createdAt, instanceId: decoded.instanceId };
}

export function decodeLeaderboardCursor(cursor: string): {
  rank: number;
  instancePlayerId: string;
} {
  const record = decodeBase64JsonCursor<Record<string, unknown>>(cursor);
  if (
    !isObjectRecord(record) ||
    typeof record.rank !== 'number' ||
    typeof record.instancePlayerId !== 'string'
  ) {
    throw new BadRequestException('Invalid cursor');
  }

  return { rank: record.rank, instancePlayerId: record.instancePlayerId };
}

export function decodeInstancePlayerCursor(cursor: string): {
  joinedAt: string;
  instancePlayerId: string;
} {
  const record = decodeBase64JsonCursor<Record<string, unknown>>(cursor);
  if (
    !isObjectRecord(record) ||
    typeof record.joinedAt !== 'string' ||
    typeof record.instancePlayerId !== 'string'
  ) {
    throw new BadRequestException('Invalid cursor');
  }

  return { joinedAt: record.joinedAt, instancePlayerId: record.instancePlayerId };
}

import { BadRequestException } from '@nestjs/common';

import { decodeBase64JsonCursor } from '@/common/utils/cursor.util';
import { isObjectRecord } from '@/common/utils/object.util';

export function decodeInstanceCursor(cursor: string): { createdAt: string; instanceId: string } {
  let decoded: unknown;
  try {
    // `'base64'` accepts both standard base64 and base64url on Node.js >= 14.
    decoded = JSON.parse(Buffer.from(cursor, 'base64').toString('utf-8'));
  } catch {
    throw new BadRequestException('Invalid cursor');
  }

  if (!isObjectRecord(decoded)) {
    throw new BadRequestException('Invalid cursor');
  }

  if (typeof decoded.createdAt !== 'string' || typeof decoded.instanceId !== 'string') {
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

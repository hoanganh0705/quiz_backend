import { Injectable, OnModuleDestroy, Optional } from '@nestjs/common';

import { RedisService } from '@/core/redis/redis.service';

const PRESENCE_KEY_PREFIX = 'chat:presence';
const PRESENCE_TTL_SECONDS = 3_600;
const PRESENCE_TTL_MS = PRESENCE_TTL_SECONDS * 1_000;
const MAX_TRACKED_SOCKETS_PER_USER = 50;

/**
 * Multi-replica chat socket presence tracker.
 *
 * Uses a Redis ZSET per user (`chat:presence:{userId}`) scored by connection
 * timestamp so stale socket IDs from crashed replicas naturally age out and
 * multi-tab `0→1` / `1→0` transitions remain accurate across replicas.
 *
 * Falls back to an in-process Map when `RedisService` is unavailable (e.g. unit tests).
 */
@Injectable()
export class ChatPresenceService implements OnModuleDestroy {
  private readonly localSockets = new Map<string, Set<string>>();

  constructor(@Optional() private readonly redis?: RedisService) {}

  async onModuleDestroy(): Promise<void> {
    if (!this.redis) {
      this.localSockets.clear();
      return;
    }

    const cleanups: Promise<unknown>[] = [];
    for (const [userId, socketIds] of this.localSockets.entries()) {
      const key = this.keyFor(userId);
      for (const socketId of socketIds) {
        cleanups.push(this.redis.zrem(key, socketId).catch(() => undefined));
      }
    }
    this.localSockets.clear();
    await Promise.all(cleanups);
  }

  async clearUserPresence(userId: string): Promise<void> {
    this.localSockets.delete(userId);
    if (this.redis) {
      await this.redis.del(this.keyFor(userId)).catch(() => undefined);
    }
  }

  async registerSocket(
    userId: string,
    socketId: string,
  ): Promise<{ wasOffline: boolean; activeSockets: number }> {
    const localSet = this.getOrCreateLocalSet(userId);
    const wasLocallyOffline = localSet.size === 0;
    localSet.add(socketId);

    if (!this.redis) {
      return { wasOffline: wasLocallyOffline, activeSockets: localSet.size };
    }

    const key = this.keyFor(userId);
    const now = Date.now();
    const minScore = now - PRESENCE_TTL_MS;

    const existing = await this.redis.zrangeByScore(
      key,
      minScore,
      '+inf',
      MAX_TRACKED_SOCKETS_PER_USER,
    );
    await this.redis.zaddByScore(key, now, socketId);
    await this.redis.expire(key, PRESENCE_TTL_SECONDS);

    const activeCount = existing.some((e) => e.member === socketId)
      ? existing.length
      : existing.length + 1;

    return {
      wasOffline: existing.length === 0,
      activeSockets: Math.max(activeCount, localSet.size),
    };
  }

  async unregisterSocket(
    userId: string,
    socketId: string,
  ): Promise<{ wentOffline: boolean; activeSockets: number }> {
    const localSet = this.localSockets.get(userId);
    let wentLocallyOffline = false;
    if (localSet) {
      localSet.delete(socketId);
      if (localSet.size === 0) {
        this.localSockets.delete(userId);
        wentLocallyOffline = true;
      }
    }

    if (!this.redis) {
      return { wentOffline: wentLocallyOffline, activeSockets: localSet?.size ?? 0 };
    }

    const key = this.keyFor(userId);
    await this.redis.zrem(key, socketId);
    const remaining = await this.redis.zrangeByScore(
      key,
      Date.now() - PRESENCE_TTL_MS,
      '+inf',
      MAX_TRACKED_SOCKETS_PER_USER,
    );

    return {
      wentOffline: remaining.length === 0,
      activeSockets: remaining.length,
    };
  }

  async getActiveSocketCount(userId: string): Promise<number> {
    if (!this.redis) {
      return this.localSockets.get(userId)?.size ?? 0;
    }
    const entries = await this.redis.zrangeByScore(
      this.keyFor(userId),
      Date.now() - PRESENCE_TTL_MS,
      '+inf',
      MAX_TRACKED_SOCKETS_PER_USER,
    );
    return entries.length;
  }

  isLocallyOnline(userId: string): boolean {
    const sockets = this.localSockets.get(userId);
    return Boolean(sockets && sockets.size > 0);
  }

  async filterOnlineUserIds(userIds: readonly string[]): Promise<string[]> {
    if (userIds.length === 0) return [];
    if (!this.redis) {
      return userIds.filter((id) => this.isLocallyOnline(id));
    }

    const minScore = Date.now() - PRESENCE_TTL_MS;
    const checks = await Promise.all(
      userIds.map(async (userId) => {
        const entries = await this.redis!.zrangeByScore(this.keyFor(userId), minScore, '+inf', 1);
        return entries.length > 0 ? userId : null;
      }),
    );
    return checks.filter((id): id is string => id !== null);
  }

  get hasDistributedBacking(): boolean {
    return Boolean(this.redis);
  }

  private keyFor(userId: string): string {
    return `${PRESENCE_KEY_PREFIX}:${userId}`;
  }

  private getOrCreateLocalSet(userId: string): Set<string> {
    let sockets = this.localSockets.get(userId);
    if (!sockets) {
      sockets = new Set();
      this.localSockets.set(userId, sockets);
    }
    return sockets;
  }
}

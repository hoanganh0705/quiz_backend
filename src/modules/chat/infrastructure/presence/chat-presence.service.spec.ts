import { ChatPresenceService } from './chat-presence.service';

import type { RedisService } from '@/core/redis/redis.service';

function makeFakeRedis() {
  const zsets = new Map<string, Map<string, number>>();
  return {
    zaddByScore: jest.fn(async (key: string, score: number, member: string) => {
      let set = zsets.get(key);
      if (!set) {
        set = new Map();
        zsets.set(key, set);
      }
      set.set(member, score);
      return 1;
    }),
    zrem: jest.fn(async (key: string, member: string) => {
      const set = zsets.get(key);
      return set ? set.delete(member) : false;
    }),
    zrangeByScore: jest.fn(async (key: string, min: number | string) => {
      const set = zsets.get(key);
      if (!set) return [];
      const minScore = typeof min === 'number' ? min : Number(min);
      return Array.from(set.entries())
        .filter(([, score]) => score >= minScore)
        .map(([member, score]) => ({ member, score }));
    }),
    expire: jest.fn(async () => true),
  };
}

describe('ChatPresenceService', () => {
  it('tracks multi-replica sockets accurately in Redis ZSET', async () => {
    const redis = makeFakeRedis();
    const replicaA = new ChatPresenceService(redis as unknown as RedisService);
    const replicaB = new ChatPresenceService(redis as unknown as RedisService);

    const r1 = await replicaA.registerSocket('user-1', 'sock-a1');
    expect(r1).toEqual({ wasOffline: true, activeSockets: 1 });

    // Second tab connects on a different replica — should NOT emit 0→1 again
    const r2 = await replicaB.registerSocket('user-1', 'sock-b1');
    expect(r2).toEqual({ wasOffline: false, activeSockets: 2 });

    // Closing tab on Replica A must NOT mark user offline while Replica B is open
    const d1 = await replicaA.unregisterSocket('user-1', 'sock-a1');
    expect(d1).toEqual({ wentOffline: false, activeSockets: 1 });

    // Replica A sees user-1 as online via Redis
    expect(await replicaA.filterOnlineUserIds(['user-1', 'user-2'])).toEqual(['user-1']);

    // Closing final tab on Replica B transitions 1→0
    const d2 = await replicaB.unregisterSocket('user-1', 'sock-b1');
    expect(d2).toEqual({ wentOffline: true, activeSockets: 0 });
    expect(await replicaA.filterOnlineUserIds(['user-1'])).toEqual([]);
  });

  it('falls back to local in-memory tracking when Redis is omitted', async () => {
    const service = new ChatPresenceService();
    expect(service.hasDistributedBacking).toBe(false);

    const r1 = await service.registerSocket('user-1', 'sock-1');
    expect(r1).toEqual({ wasOffline: true, activeSockets: 1 });
    expect(await service.filterOnlineUserIds(['user-1', 'user-2'])).toEqual(['user-1']);

    const d1 = await service.unregisterSocket('user-1', 'sock-1');
    expect(d1).toEqual({ wentOffline: true, activeSockets: 0 });
  });
});

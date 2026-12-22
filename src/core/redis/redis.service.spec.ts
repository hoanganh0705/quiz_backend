import Redis from 'ioredis';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisTracingWrapper } from '@/core/observability/redis-tracing.wrapper';
import { RedisCircuitBreaker } from './redis-circuit-breaker';
import { RedisService } from './redis.service';

class PassThroughBreaker extends RedisCircuitBreaker {
  constructor() {
    super({ failureThreshold: 100, resetTimeoutMs: 1000 });
  }
  override async exec<T>(_fallback: T, task: () => Promise<T>): Promise<T> {
    return task();
  }
}

interface WrapperProbe {
  wrap: jest.Mock;
}

function makeWrapper(overrides: Record<string, jest.Mock> = {}): WrapperProbe & {
  tracedClient: Redis;
} {
  const tracedClient: Record<string, unknown> = {
    duplicate: jest.fn(),
    status: 'ready',
  };
  for (const [name, fn] of Object.entries(overrides)) {
    tracedClient[name] = fn;
  }

  const wrap = jest.fn(() => tracedClient);
  return { wrap, tracedClient: tracedClient as Redis };
}

function makeLogger() {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as never;
}

function makeTracedService(wrapper: RedisTracingWrapper): RedisService {
  return new RedisService(
    {
      url: 'redis://localhost:6379',
      keyPrefix: 'test',
      circuit: { failureThreshold: 5, resetTimeoutMs: 30_000 },
    },
    makeLogger(),
    new PassThroughBreaker(),
    wrapper,
  );
}

interface RedisFake {
  client: {
    scan: jest.Mock;
    unlink: jest.Mock;
    eval: jest.Mock;
  };
}

function makeServiceWithClient(keyPrefix = ''): { service: RedisService; redis: RedisFake } {
  const redis: RedisFake = {
    client: {
      scan: jest.fn(),
      unlink: jest.fn(),
      eval: jest.fn(),
    },
  };

  const service = new RedisService(
    { url: 'redis://localhost:6379', keyPrefix } as never,
    makeLogger(),
    new PassThroughBreaker(),
  );
  (service as unknown as { client: RedisFake['client'] }).client = redis.client;

  return { service, redis };
}

describe('RedisService — RedisTracingWrapper wiring', () => {
  it('wraps the underlying ioredis client once during construction', () => {
    const probe = makeWrapper();

    makeTracedService(probe as unknown as RedisTracingWrapper);

    expect(probe.wrap).toHaveBeenCalledTimes(1);
  });

  it('exposes a get() that ultimately flows through the traced client', async () => {
    const tracedGet = jest.fn(async () => 'value');
    const probe = makeWrapper({ get: tracedGet });
    const service = makeTracedService(probe as unknown as RedisTracingWrapper);

    const result = await service.get('any-key');

    expect(result).toBe('value');
    expect(tracedGet).toHaveBeenCalledWith('any-key');
  });
});

describe('RedisService.unlinkByPattern', () => {
  it('returns 0 when no keys match the pattern', async () => {
    const { service, redis } = makeServiceWithClient();
    redis.client.scan.mockResolvedValueOnce(['0', []]);
    await expect(service.unlinkByPattern('quiz:list:v1:*')).resolves.toBe(0);
    expect(redis.client.unlink).not.toHaveBeenCalled();
  });

  it('unlinks every matching key and finishes the cursor', async () => {
    const { service, redis } = makeServiceWithClient();
    redis.client.scan
      .mockResolvedValueOnce(['7', ['quiz:list:v1:a', 'quiz:list:v1:b']])
      .mockResolvedValueOnce(['0', ['quiz:list:v1:c']]);
    redis.client.unlink.mockResolvedValueOnce(2).mockResolvedValueOnce(1);

    const count = await service.unlinkByPattern('quiz:list:v1:*');

    expect(count).toBe(3);
    expect(redis.client.scan).toHaveBeenCalledTimes(2);
    expect(redis.client.scan).toHaveBeenNthCalledWith(
      1,
      '0',
      'MATCH',
      'quiz:list:v1:*',
      'COUNT',
      100,
    );
    expect(redis.client.scan).toHaveBeenNthCalledWith(
      2,
      '7',
      'MATCH',
      'quiz:list:v1:*',
      'COUNT',
      100,
    );
    expect(redis.client.unlink).toHaveBeenCalledTimes(2);
    expect(redis.client.unlink).toHaveBeenNthCalledWith(1, 'quiz:list:v1:a', 'quiz:list:v1:b');
    expect(redis.client.unlink).toHaveBeenNthCalledWith(2, 'quiz:list:v1:c');
  });

  it('respects a custom batch size', async () => {
    const { service, redis } = makeServiceWithClient();
    redis.client.scan.mockResolvedValueOnce(['0', ['quiz:list:v1:x']]);
    redis.client.unlink.mockResolvedValueOnce(1);

    await service.unlinkByPattern('quiz:list:v1:*', 250);

    expect(redis.client.scan).toHaveBeenCalledWith('0', 'MATCH', 'quiz:list:v1:*', 'COUNT', 250);
  });

  it('swallows the unlink count returned as 0 (treated as 0 deleted)', async () => {
    const { service, redis } = makeServiceWithClient();
    redis.client.scan.mockResolvedValueOnce(['0', ['quiz:list:v1:gone']]);
    redis.client.unlink.mockResolvedValueOnce(0);

    await expect(service.unlinkByPattern('quiz:list:v1:*')).resolves.toBe(0);
  });

  it('prepends keyPrefix to SCAN MATCH and strips keyPrefix before UNLINK', async () => {
    const { service, redis } = makeServiceWithClient('dev:');
    redis.client.scan.mockResolvedValueOnce(['0', ['dev:quiz:list:v1:a', 'dev:quiz:list:v1:b']]);
    redis.client.unlink.mockResolvedValueOnce(2);

    const count = await service.unlinkByPattern('quiz:list:v1:*');

    expect(count).toBe(2);
    expect(redis.client.scan).toHaveBeenCalledWith(
      '0',
      'MATCH',
      'dev:quiz:list:v1:*',
      'COUNT',
      100,
    );
    expect(redis.client.unlink).toHaveBeenCalledWith('quiz:list:v1:a', 'quiz:list:v1:b');
  });
});

describe('CacheProvider contract surface', () => {
  it('exposes unlinkByPattern', () => {
    const { service } = makeServiceWithClient();
    const cache: CacheProvider = service;
    expect(typeof cache.unlinkByPattern).toBe('function');
  });
});

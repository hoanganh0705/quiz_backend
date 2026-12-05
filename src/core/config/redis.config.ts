import { ConfigType, registerAs } from '@nestjs/config';
import { parseBooleanEnv, parsePositiveIntEnv, parseRedisKeyPrefixEnv } from './env.parsers';

export const redisConfig = registerAs('redis', () => ({
  url: process.env.REDIS_URL ?? '',
  keyPrefix: parseRedisKeyPrefixEnv(process.env.REDIS_KEY_PREFIX, process.env.NODE_ENV),
  disableSocketAdapter: parseBooleanEnv(
    process.env.DISABLE_REDIS_SOCKET_ADAPTER,
    false,
    'DISABLE_REDIS_SOCKET_ADAPTER',
  ),
  circuit: {
    failureThreshold: parsePositiveIntEnv(
      process.env.REDIS_CIRCUIT_FAILURE_THRESHOLD,
      5,
      'REDIS_CIRCUIT_FAILURE_THRESHOLD',
    ),
    resetTimeoutMs: parsePositiveIntEnv(
      process.env.REDIS_CIRCUIT_RESET_TIMEOUT_MS,
      30_000,
      'REDIS_CIRCUIT_RESET_TIMEOUT_MS',
    ),
  },
}));

export type RedisConfig = ConfigType<typeof redisConfig>;

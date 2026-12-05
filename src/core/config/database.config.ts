import { ConfigType, registerAs } from '@nestjs/config';
import { parsePositiveIntEnv } from './env.parsers';

const DEFAULT_POOL_MAX = 10;
const DEFAULT_POOL_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_POOL_CONNECTION_TIMEOUT_MS = 10_000;
const DEFAULT_POOL_STATEMENT_TIMEOUT_MS = 30_000;

export const databaseConfig = registerAs('database', () => ({
  url: process.env.DATABASE_URL ?? '',
  readReplicaUrl: process.env.DATABASE_READ_REPLICA_URL || null,
  pool: {
    max: parsePositiveIntEnv(process.env.DATABASE_POOL_MAX, DEFAULT_POOL_MAX, 'DATABASE_POOL_MAX'),
    idleTimeoutMillis: parsePositiveIntEnv(
      process.env.DATABASE_POOL_IDLE_TIMEOUT_MS,
      DEFAULT_POOL_IDLE_TIMEOUT_MS,
      'DATABASE_POOL_IDLE_TIMEOUT_MS',
    ),
    connectionTimeoutMillis: parsePositiveIntEnv(
      process.env.DATABASE_POOL_CONNECTION_TIMEOUT_MS,
      DEFAULT_POOL_CONNECTION_TIMEOUT_MS,
      'DATABASE_POOL_CONNECTION_TIMEOUT_MS',
    ),
    statementTimeoutMs: parsePositiveIntEnv(
      process.env.DATABASE_POOL_STATEMENT_TIMEOUT_MS,
      DEFAULT_POOL_STATEMENT_TIMEOUT_MS,
      'DATABASE_POOL_STATEMENT_TIMEOUT_MS',
    ),
  },
}));

export type DatabaseConfig = ConfigType<typeof databaseConfig>;

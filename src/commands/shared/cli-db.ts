import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/core/database/schema';

export type CliDb = ReturnType<typeof createDrizzleInstance>;
export type CliTx = Parameters<Parameters<CliDb['transaction']>[0]>[0];

export interface CliDbClientOptions {
  /** Human-readable CLI name used in error messages (e.g. 'seeds', 'outbox operations'). */
  operationName: string;
  /** Env var that must equal `'true'` to permit running when `NODE_ENV === 'production'`. */
  allowProdEnvVar: string;
  /** Optional custom env bag (defaults to `process.env`; injectable for tests). */
  env?: NodeJS.ProcessEnv;
  /** Connection timeout in ms (defaults to 10s). */
  connectionTimeoutMs?: number;
  /** Per-statement timeout in ms (defaults to 60s). */
  statementTimeoutMs?: number;
}

export interface CliDbClient {
  readonly db: CliDb;
  readonly close: () => Promise<void>;
}

const createDrizzleInstance = (pool: Pool) => drizzle(pool, { schema });

export const requireEnv = (
  key: string,
  operationName = 'CLI operations',
  env: NodeJS.ProcessEnv = process.env,
): string => {
  const value = env[key];
  if (!value || value.trim().length === 0) {
    throw new Error(`${key} is required to run ${operationName}`);
  }
  return value;
};

export const assertProductionSafety = (
  allowProdEnvVar: string,
  operationName: string,
  env: NodeJS.ProcessEnv = process.env,
): void => {
  if (env.NODE_ENV === 'production' && env[allowProdEnvVar] !== 'true') {
    throw new Error(
      `Refusing to run ${operationName} in production. Set ${allowProdEnvVar}=true to override.`,
    );
  }
};

/**
 * Lazily creates a standalone PostgreSQL pool + Drizzle client for one-shot CLI
 * commands. Enforces production safety and required env vars at call time rather
 * than at module-import time so `--help` and unit tests work without a live DB.
 */
export const createCliDbClient = (options: CliDbClientOptions): CliDbClient => {
  const env = options.env ?? process.env;
  assertProductionSafety(options.allowProdEnvVar, options.operationName, env);
  const databaseUrl = requireEnv('DATABASE_URL', options.operationName, env);

  const connectionTimeoutMillis = options.connectionTimeoutMs ?? 10_000;
  const statementTimeoutMs = options.statementTimeoutMs ?? 60_000;

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis,
  });

  pool.on('connect', (client) => {
    void client.query(`SET statement_timeout = ${statementTimeoutMs}`).catch(() => {});
  });

  const db = createDrizzleInstance(pool);

  return {
    db,
    close: async () => {
      await pool.end();
    },
  };
};

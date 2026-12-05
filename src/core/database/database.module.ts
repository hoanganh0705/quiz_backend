/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-redundant-type-constituents */
import { Global, Inject, Logger, Module, Optional, type OnModuleDestroy } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PinoLogger } from 'nestjs-pino';
import { Pool } from 'pg';
import * as schema from './schema';
import { DRIZZLE, DRIZZLE_READ } from './drizzle.constants';
import { databaseConfig } from '@/core/config';
import type { DatabaseConfig } from '@/core/config';

const DRIZZLE_POOLS = Symbol('DRIZZLE_POOLS');

interface ManagedPools {
  primary: Pool;
  replica: Pool | null;
}

const createPgPool = (
  config: DatabaseConfig,
  connectionString: string,
  role: 'primary' | 'replica',
  logger?: PinoLogger,
): Pool => {
  const fallbackLogger = new Logger(DatabaseModule.name);
  const pool = new Pool({
    connectionString,
    max: config.pool.max,
    idleTimeoutMillis: config.pool.idleTimeoutMillis,
    connectionTimeoutMillis: config.pool.connectionTimeoutMillis,
    statement_timeout: config.pool.statementTimeoutMs,
  });

  pool.on('error', (err: Error) => {
    const payload = {
      event: 'database.pool.error',
      role,
      message: err.message,
    };
    if (logger) {
      logger.error(payload, 'Unexpected error on idle PostgreSQL client');
    } else {
      fallbackLogger.error(JSON.stringify(payload));
    }
  });

  return pool;
};

const createDrizzleFromPool = (pool: Pool) => drizzle(pool, { schema });

export type DrizzleDB = ReturnType<typeof createDrizzleFromPool>;

@Global()
@Module({
  providers: [
    {
      provide: DRIZZLE_POOLS,
      inject: [databaseConfig.KEY, { token: PinoLogger, optional: true }],
      useFactory: (config: DatabaseConfig, logger?: PinoLogger): ManagedPools => {
        logger?.setContext(DatabaseModule.name);
        const primary = createPgPool(config, config.url, 'primary', logger);
        const replica = config.readReplicaUrl
          ? createPgPool(config, config.readReplicaUrl, 'replica', logger)
          : null;
        return { primary, replica };
      },
    },
    {
      provide: DRIZZLE,
      inject: [DRIZZLE_POOLS],
      useFactory: (pools: ManagedPools): DrizzleDB => createDrizzleFromPool(pools.primary),
    },
    {
      provide: DRIZZLE_READ,
      inject: [DRIZZLE_POOLS, DRIZZLE],
      useFactory: (pools: ManagedPools, primary: DrizzleDB): DrizzleDB => {
        if (pools.replica) {
          return createDrizzleFromPool(pools.replica);
        }
        return primary;
      },
    },
  ],
  exports: [DRIZZLE, DRIZZLE_READ],
})
export class DatabaseModule implements OnModuleDestroy {
  private readonly fallbackLogger = new Logger(DatabaseModule.name);

  constructor(
    @Inject(DRIZZLE_POOLS)
    private readonly pools: ManagedPools,
    @Optional()
    private readonly logger?: PinoLogger,
  ) {}

  async onModuleDestroy(): Promise<void> {
    const closePool = async (pool: Pool, role: 'primary' | 'replica'): Promise<void> => {
      try {
        await pool.end();
      } catch (err) {
        const payload = {
          event: 'database.pool.close_failed',
          role,
          message: err instanceof Error ? err.message : String(err),
        };
        if (this.logger) {
          this.logger.warn(payload, 'Failed to cleanly close PostgreSQL pool');
        } else {
          this.fallbackLogger.warn(JSON.stringify(payload));
        }
      }
    };

    await closePool(this.pools.primary, 'primary');
    if (this.pools.replica) {
      await closePool(this.pools.replica, 'replica');
    }
  }
}

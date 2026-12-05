/**
 * Server configuration.
 * Provides typed access to server-related environment variables.
 */
import { ConfigType, registerAs } from '@nestjs/config';
import { parseBooleanEnv, parseCorsOrigins, parsePositiveIntEnv } from './env.parsers';

export { parseCorsOrigins };

export const serverConfig = registerAs('server', () => ({
  port: parsePositiveIntEnv(process.env.PORT, 3000, 'PORT'),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  corsOrigins: parseCorsOrigins(process.env.CORS_ORIGINS),
  trustProxy: parseBooleanEnv(process.env.TRUST_PROXY, false, 'TRUST_PROXY'),
}));

export type ServerConfig = ConfigType<typeof serverConfig>;

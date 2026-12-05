/**
 * Swagger configuration.
 * Provides typed access to Swagger/OpenAPI documentation environment variables.
 */
import { ConfigType, registerAs } from '@nestjs/config';
import { parseOptionalBooleanEnv } from './env.parsers';

export const swaggerConfig = registerAs('swagger', () => ({
  /**
   * Tri-state boolean:
   * - `true`: explicitly enabled (even in production)
   * - `false`: explicitly disabled (even in development/staging)
   * - `undefined`: unset -> default to enabled outside production
   */
  enabled: parseOptionalBooleanEnv(process.env.SWAGGER_ENABLED, 'SWAGGER_ENABLED'),
}));

export type SwaggerConfig = ConfigType<typeof swaggerConfig>;

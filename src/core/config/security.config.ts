/**
 * Security configuration.
 * Provides typed access to security-related environment variables.
 */
import { ConfigType, registerAs } from '@nestjs/config';
import { parseBooleanEnv } from './env.parsers';

export const securityConfig = registerAs('security', () => ({
  sessionBindingStrict: parseBooleanEnv(
    process.env.SESSION_BINDING_STRICT,
    false,
    'SESSION_BINDING_STRICT',
  ),
}));

export type SecurityConfig = ConfigType<typeof securityConfig>;

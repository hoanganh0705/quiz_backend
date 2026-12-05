import { ConfigType, registerAs } from '@nestjs/config';
import { parsePositiveIntEnv } from './env.parsers';

export const coinAdminConfig = registerAs('coinAdmin', () => ({
  dailyCapPerAdmin: parsePositiveIntEnv(
    process.env.COIN_ADMIN_DAILY_CAP_PER_ADMIN,
    10_000_000,
    'COIN_ADMIN_DAILY_CAP_PER_ADMIN',
  ),
}));

export type CoinAdminConfig = ConfigType<typeof coinAdminConfig>;

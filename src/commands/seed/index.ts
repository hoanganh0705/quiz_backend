import 'dotenv/config';
import { createCliDbClient } from '../shared/cli-db';
import {
  logger,
  recorder,
  writeSeedRecord,
  type SeedContext,
  type SeedDb,
  type SeedDomain,
  type SeedSummary,
} from './infrastructure';
import {
  createBadgesDomain,
  createCategoriesDomain,
  createPaymentProductsDomain,
  createTagsDomain,
  createUserProfilesDomain,
  createUsersDomain,
} from './foundation';
import {
  createAttemptDomain,
  createBookmarkDomain,
  createCommentDomain,
  createDailyChallengeDomain,
  createNotificationDomain,
  createQuizDomain,
  createQuizStatsReconcileDomain,
  createRankingDomain,
  createReviewDomain,
  createSocialDomain,
  createUserBadgeDomain,
  createWalletDomain,
} from './development';
import { createInstanceDomain, createTournamentDomain } from './scenarios';

export type SeedTarget = 'foundation' | 'development' | 'scenarios' | 'all';

export const ALLOW_PROD_SEED_ENV_VAR = 'ALLOW_PROD_SEED';

export const parseSeedTarget = (arg: string | undefined): SeedTarget => {
  if (arg === undefined || arg === 'all') return 'all';
  if (arg === 'foundation' || arg === 'development' || arg === 'scenarios') return arg;
  throw new Error(
    `Unknown seed target "${arg}". Expected one of: foundation | development | scenarios | all`,
  );
};

const runStage = async (
  db: SeedDb,
  label: string,
  domains: readonly SeedDomain[],
  ctx: SeedContext,
): Promise<SeedSummary[]> => {
  const summaries: SeedSummary[] = [];

  await logger.group(label, async () => {
    for (const seedDomain of domains) {
      const domainSummaries = await db.transaction((tx) => seedDomain.run(tx, ctx));
      summaries.push(...domainSummaries);
    }
  });

  for (const s of summaries) {
    logger.info(`${label} summary`, {
      domain: s.domain,
      inserted: s.inserted,
      updated: s.updated,
      skipped: s.skipped,
    });
  }

  return summaries;
};

const FOUNDATION_DOMAINS: readonly SeedDomain[] = [
  createBadgesDomain(),
  createUsersDomain(),
  createUserProfilesDomain(),
  createCategoriesDomain(),
  createTagsDomain(),
  createPaymentProductsDomain(),
];

const DEVELOPMENT_DOMAINS: readonly SeedDomain[] = [
  createQuizDomain(),
  createAttemptDomain(),
  createWalletDomain(),
  createSocialDomain(),
  createDailyChallengeDomain(),
  createRankingDomain(),
  createUserBadgeDomain(),
  createNotificationDomain(),
  createReviewDomain(),
  createCommentDomain(),
  createBookmarkDomain(),
  createQuizStatsReconcileDomain(),
];

const SCENARIO_DOMAINS: readonly SeedDomain[] = [createTournamentDomain(), createInstanceDomain()];

const main = async (): Promise<void> => {
  const target = parseSeedTarget(process.argv[2]);
  const client = createCliDbClient({
    operationName: 'seeds',
    allowProdEnvVar: ALLOW_PROD_SEED_ENV_VAR,
  });

  try {
    const ctx: SeedContext = { nowIso: new Date().toISOString() };
    logger.info(`Starting seed target: ${target}`);

    if (target === 'foundation' || target === 'all') {
      await runStage(client.db, 'Foundation seeds', FOUNDATION_DOMAINS, ctx);
    }

    if (target === 'development' || target === 'all') {
      await runStage(client.db, 'Development seeds', DEVELOPMENT_DOMAINS, ctx);
    }

    if (target === 'scenarios' || target === 'all') {
      await runStage(client.db, 'Scenario seeds', SCENARIO_DOMAINS, ctx);
    }

    logger.info('Seed completed successfully.');

    if (process.env.WRITE_SEED_RECORD !== 'false') {
      writeSeedRecord(process.cwd(), {
        redactCredentials: process.env.NODE_ENV === 'production',
      });
    }
  } finally {
    recorder.clear();
    await client.close();
  }
};

if (require.main === module) {
  main().catch((error: unknown) => {
    logger.error('Seed failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
  });
}

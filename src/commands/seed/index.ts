import 'dotenv/config';
import { closePool } from './infrastructure';
import { logger } from './infrastructure/seed-logger';
import { recorder, writeSeedRecord } from './infrastructure/seed-recorder';
import type { SeedSummary } from './infrastructure/types';

import {
  runUsersSeed,
  runUserProfilesSeed,
  runCategoriesSeed,
  runTagsSeed,
  runBadgesSeed,
  runPaymentProductsSeed,
} from './foundation';

import {
  runQuizSeed,
  runAttemptSeed,
  runWalletSeed,
  runSocialSeed,
  runDailyChallengeSeed,
  runBookmarkSeed,
  runReviewSeed,
  runCommentSeed,
  runRankingSeed,
  runUserBadgeSeed,
  runNotificationSeed,
} from './development';

import { runTournamentSeed, runInstanceSeed } from './scenarios';

type SeedTarget = 'foundation' | 'development' | 'scenarios' | 'all';

const parseTarget = (): SeedTarget => {
  const arg = process.argv[2];
  if (arg === 'foundation') return 'foundation';
  if (arg === 'development') return 'development';
  if (arg === 'scenarios') return 'scenarios';
  return 'all';
};

const runFoundation = async (): Promise<void> => {
  let summaries: SeedSummary[] = [];
  await logger.group('Foundation seeds', async () => {
    const results: SeedSummary[] = [];
    // Order: badges (no FK deps) → users (needed by quiz/attempt seeds) → user profiles → categories/tags
    results.push(await runBadgesSeed());
    results.push(await runUsersSeed());
    results.push(await runUserProfilesSeed());
    results.push(await runCategoriesSeed());
    results.push(await runTagsSeed());
    results.push(await runPaymentProductsSeed());
    summaries = results;
  });
  console.log('\nFoundation summary:');
  for (const s of summaries) {
    console.log(
      `  ${s.domain}: inserted=${s.inserted}, updated=${s.updated}, skipped=${s.skipped}`,
    );
  }
};

const runDevelopment = async (): Promise<void> => {
  let summaries: SeedSummary[] = [];
  await logger.group('Development seeds', async () => {
    const results: SeedSummary[] = [];
    // Order: quizzes (base) → attempts → wallets → social → daily challenge → ranking → earned badges → notifications → reviews/comments/bookmarks
    results.push(...(await runQuizSeed()));
    results.push(...(await runAttemptSeed()));
    results.push(...(await runWalletSeed()));
    results.push(...(await runSocialSeed()));
    results.push(...(await runDailyChallengeSeed()));
    results.push(...(await runRankingSeed()));
    results.push(...(await runUserBadgeSeed()));
    results.push(...(await runNotificationSeed()));
    results.push(...(await runReviewSeed()));
    results.push(...(await runCommentSeed()));
    results.push(...(await runBookmarkSeed()));
    summaries = results;
  });
  console.log('\nDevelopment summary:');
  for (const s of summaries) {
    console.log(
      `  ${s.domain}: inserted=${s.inserted}, updated=${s.updated}, skipped=${s.skipped}`,
    );
  }
};

const runScenarios = async (): Promise<void> => {
  let summaries: SeedSummary[] = [];
  await logger.group('Scenario seeds', async () => {
    const results: SeedSummary[] = [];
    results.push(...(await runTournamentSeed()));
    results.push(...(await runInstanceSeed()));
    summaries = results;
  });
  console.log('\nScenario summary:');
  for (const s of summaries) {
    console.log(
      `  ${s.domain}: inserted=${s.inserted}, updated=${s.updated}, skipped=${s.skipped}`,
    );
  }
};

const main = async (): Promise<void> => {
  const target = parseTarget();

  logger.info(`Starting seed target: ${target}`);

  if (target === 'foundation' || target === 'all') {
    await runFoundation();
  }

  if (target === 'development' || target === 'all') {
    await runDevelopment();
  }

  if (target === 'scenarios' || target === 'all') {
    await runScenarios();
  }

  console.log('\nSeed completed successfully.');

  writeSeedRecord(process.cwd());
};

main()
  .then(() => {
    console.log('\nAll seeds applied.');
  })
  .catch((error) => {
    logger.error('Seed failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
  })
  .finally(async () => {
    recorder.clear();
    await closePool();
  });

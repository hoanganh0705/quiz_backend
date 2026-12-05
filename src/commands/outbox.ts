import 'dotenv/config';
import {
  ALLOW_PROD_OUTBOX_ENV_VAR,
  OUTBOX_USAGE,
  inspectOutbox,
  isHelpRequest,
  recoverOutbox,
} from './outbox.command';
import { createCliDbClient } from './shared/cli-db';

async function main(): Promise<void> {
  const subcommand = process.argv[2];
  const subArgs = process.argv.slice(3);

  if (isHelpRequest(subcommand, subArgs)) {
    console.log(OUTBOX_USAGE);
    return;
  }

  if (subcommand !== 'inspect' && subcommand !== 'retry' && subcommand !== 'discard') {
    console.log(OUTBOX_USAGE);
    throw new Error(`Unknown outbox subcommand: ${subcommand}`);
  }

  const client = createCliDbClient({
    operationName: 'outbox operations',
    allowProdEnvVar: ALLOW_PROD_OUTBOX_ENV_VAR,
  });

  try {
    if (subcommand === 'inspect') {
      await inspectOutbox(client.db, subArgs);
      return;
    }
    await recoverOutbox(client.db, subcommand, subArgs);
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error('[outbox] failed:', error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

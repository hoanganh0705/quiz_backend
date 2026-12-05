import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { logger } from './seed-logger';

export type SeedRecord = {
  kind: string;
  id: string;
  fields: Record<string, string>;
  /** Optional richer supplementary data rendered as a JSON block. */
  details?: Record<string, unknown>;
  /** Optional override for the markdown section heading (defaults to the kind). */
  heading?: string;
};

export interface WriteSeedRecordOptions {
  /**
   * When true, masks `password` fields and omits plaintext `curl` login
   * snippets. Defaults to `process.env.NODE_ENV === 'production'`.
   */
  redactCredentials?: boolean;
  /** Optional deterministic timestamp for testing. */
  generatedAt?: string;
}

class SeedRecorder {
  private records: SeedRecord[] = [];

  record(record: SeedRecord): void {
    this.records.push(record);
  }

  /** Group records by their (heading || kind) for the report. */
  grouped(): Array<{ heading: string; records: SeedRecord[] }> {
    const byHeading = new Map<string, SeedRecord[]>();
    for (const record of this.records) {
      const heading = record.heading ?? record.kind;
      const list = byHeading.get(heading) ?? [];
      list.push(record);
      byHeading.set(heading, list);
    }
    return Array.from(byHeading.entries()).map(([heading, records]) => ({
      heading,
      records,
    }));
  }

  clear(): void {
    this.records = [];
  }
}

export const recorder = new SeedRecorder();

const escapeMd = (value: string): string => value.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export const renderSeedRecordMarkdown = (options: WriteSeedRecordOptions = {}): string => {
  const grouped = recorder.grouped();
  if (grouped.length === 0) {
    return '';
  }

  const redactCredentials = options.redactCredentials ?? process.env.NODE_ENV === 'production';
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const lines: string[] = [];

  lines.push('# Seed Record');
  lines.push('');
  lines.push(
    `> Generated at **${generatedAt}**. This file is overwritten on every ` +
      `seed run. Do not edit by hand — re-run \`pnpm db:seed:all\` to refresh.`,
  );
  lines.push('');
  lines.push(
    'Use this file to find login credentials, identifiers, and a complete reference ' +
      'of every field persisted for each seeded row (IDs, foreign keys, timestamps, ' +
      'JSON blobs, and relationships).',
  );
  lines.push('');

  for (const { heading, records } of grouped) {
    lines.push(`## ${heading}`);
    lines.push('');

    const keySet = new Set<string>();
    for (const record of records) {
      for (const key of Object.keys(record.fields)) {
        keySet.add(key);
      }
    }
    const keys = Array.from(keySet);

    lines.push(`| ${keys.join(' | ')} |`);
    lines.push(`| ${keys.map(() => '---').join(' | ')} |`);
    for (const record of records) {
      const cells = keys.map((key) => {
        const raw = record.fields[key] ?? '';
        const value =
          redactCredentials && key === 'password' && raw.length > 0 ? '[REDACTED]' : raw;
        return escapeMd(value);
      });
      lines.push(`| ${cells.join(' | ')} |`);
    }
    lines.push('');

    const detailedRecords = records.filter((r) => r.details && Object.keys(r.details).length > 0);
    if (detailedRecords.length > 0) {
      lines.push('<details>');
      lines.push('<summary>Full record details (click to expand)</summary>');
      lines.push('');
      for (const record of detailedRecords) {
        const label =
          record.fields.username ??
          record.fields.email ??
          record.fields.slug ??
          record.fields.title ??
          record.fields.name ??
          record.fields.quizSlug ??
          record.id;
        lines.push(`**${label}**`);
        lines.push('');
        lines.push('```json');
        lines.push(JSON.stringify(record.details, null, 2));
        lines.push('```');
        lines.push('');
      }
      lines.push('</details>');
      lines.push('');
    }

    if (!redactCredentials) {
      const credRecords = records.filter(
        (r) => r.fields.email && r.fields.password && r.fields.username,
      );
      if (credRecords.length > 0) {
        lines.push('<details>');
        lines.push('<summary>Quick login snippets (click to expand)</summary>');
        lines.push('');
        for (const record of credRecords) {
          const username = record.fields.username;
          const email = record.fields.email;
          const password = record.fields.password;
          lines.push('```bash');
          lines.push(
            `# ${record.fields.displayName ?? username} (${record.fields.role ?? 'user'})`,
          );
          lines.push(`curl -X POST $BASE_URL/auth/login \\`);
          lines.push(`  -H 'Content-Type: application/json' \\`);
          lines.push(`  -d '{"emailOrUsername":"${email}","password":"${password}"}'`);
          lines.push('');
          lines.push(`# Or via username:`);
          lines.push(`curl -X POST $BASE_URL/auth/login \\`);
          lines.push(`  -H 'Content-Type: application/json' \\`);
          lines.push(`  -d '{"emailOrUsername":"${username}","password":"${password}"}'`);
          lines.push('```');
          lines.push('');
        }
        lines.push('</details>');
        lines.push('');
      }
    }
  }

  return lines.join('\n');
};

export const writeSeedRecord = (
  outputDir: string,
  options: WriteSeedRecordOptions = {},
): string => {
  const markdown = renderSeedRecordMarkdown(options);
  if (markdown.length === 0) {
    logger.info('Seed record: nothing to write (no recorder.record() calls).');
    return '';
  }

  const outputPath = join(outputDir, 'SEED_RECORD.md');
  writeFileSync(outputPath, markdown, 'utf-8');
  logger.info(`Seed record written to ${outputPath}`);
  return outputPath;
};

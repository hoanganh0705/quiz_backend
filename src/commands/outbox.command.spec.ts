import {
  ALLOW_PROD_OUTBOX_ENV_VAR,
  OUTBOX_BULK_LIMIT,
  formatOutboxRow,
  inspectOutbox,
  isHelpRequest,
  parseInspectArgs,
  parseRecoverArgs,
  recoverOutbox,
  type OutboxRow,
} from './outbox.command';
import { assertProductionSafety, requireEnv, type CliDb } from './shared/cli-db';

const SAMPLE_UUID = '01950000-0000-7000-8000-000000000001';

const makeRow = (overrides: Partial<OutboxRow> = {}): OutboxRow => ({
  eventId: SAMPLE_UUID,
  aggregateType: 'auth',
  eventType: 'password_reset_requested',
  payload: {
    userId: 'u-1',
    email: 'user@example.com',
    ipAddress: '10.0.0.1',
    token: 'secret-token',
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  processedAt: null,
  attemptCount: 3,
  lastAttemptAt: '2026-01-01T00:05:00.000Z',
  nextAttemptAt: '2026-01-01T00:10:00.000Z',
  lastError: 'timeout',
  idempotencyKey: 'k-1',
  failedAt: null,
  dlqReason: null,
  correlationId: 'corr-1',
  ...overrides,
});

describe('outbox.command', () => {
  describe('parseInspectArgs', () => {
    it('applies defaults and caps --limit at 500', () => {
      expect(parseInspectArgs([])).toEqual({
        eventId: null,
        status: null,
        aggregate: null,
        limit: 50,
        includePayload: false,
      });

      expect(parseInspectArgs(['--limit=9999', '--status=dlq', '--aggregate=ranking'])).toEqual({
        eventId: null,
        status: 'dlq',
        aggregate: 'ranking',
        limit: 500,
        includePayload: false,
      });
    });

    it('accepts positional UUID or --event-id and rejects invalid values', () => {
      expect(parseInspectArgs([SAMPLE_UUID]).eventId).toBe(SAMPLE_UUID);
      expect(parseInspectArgs([`--event-id=${SAMPLE_UUID}`, '--include-payload'])).toMatchObject({
        eventId: SAMPLE_UUID,
        includePayload: true,
      });
      expect(() => parseInspectArgs(['--event-id=not-a-uuid'])).toThrow(/must be a UUID/);
      expect(() => parseInspectArgs(['--status=bogus'])).toThrow(/--status must be one of/);
      expect(() => parseInspectArgs(['--limit=0'])).toThrow(/positive integer/);
      expect(() => parseInspectArgs(['--unknown-flag'])).toThrow();
    });
  });

  describe('parseRecoverArgs', () => {
    it('parses --all as a strict boolean even when followed by positionals', () => {
      expect(parseRecoverArgs('retry', ['--all'])).toEqual({
        eventId: null,
        all: true,
        reason: null,
      });
      expect(() => parseRecoverArgs('retry', ['--all', SAMPLE_UUID])).toThrow(/not both/);
    });

    it('requires --reason for both single-event and --all discard', () => {
      expect(() => parseRecoverArgs('discard', [`--event-id=${SAMPLE_UUID}`])).toThrow(
        /requires --reason/,
      );
      expect(() => parseRecoverArgs('discard', ['--all'])).toThrow(/requires --reason/);
      expect(parseRecoverArgs('discard', ['--all', '--reason=bad payload'])).toEqual({
        eventId: null,
        all: true,
        reason: 'bad payload',
      });
    });
  });

  describe('isHelpRequest', () => {
    it('detects help invocations before DB initialization', () => {
      expect(isHelpRequest(undefined, [])).toBe(true);
      expect(isHelpRequest('help', [])).toBe(true);
      expect(isHelpRequest('--help', [])).toBe(true);
      expect(isHelpRequest('-h', [])).toBe(true);
      expect(isHelpRequest('inspect', ['--help'])).toBe(true);
      expect(isHelpRequest('inspect', ['--status=dlq'])).toBe(false);
    });
  });

  describe('formatOutboxRow redaction', () => {
    it('redacts sensitive/PII payload keys by default and allows --include-payload override', () => {
      const row = makeRow();
      const redacted = JSON.parse(formatOutboxRow(row, false)) as {
        payload: Record<string, unknown>;
      };
      expect(redacted.payload).toEqual({
        userId: 'u-1',
        email: '[REDACTED]',
        ipAddress: '[REDACTED]',
        token: '[REDACTED]',
      });

      const raw = JSON.parse(formatOutboxRow(row, true)) as { payload: Record<string, unknown> };
      expect(raw.payload.token).toBe('secret-token');
      expect(raw.payload.email).toBe('user@example.com');
    });
  });

  describe('inspectOutbox', () => {
    it('pushes aggregate filter into SQL where() rather than filtering post-limit', async () => {
      const whereSpy = jest.fn().mockResolvedValue([makeRow({ aggregateType: 'ranking' })]);
      const mockDb = {
        select: () => ({
          from: () => ({
            orderBy: () => ({
              limit: () => ({
                where: whereSpy,
              }),
            }),
          }),
        }),
      } as unknown as CliDb;

      const lines: string[] = [];
      await inspectOutbox(mockDb, ['--aggregate=ranking', '--limit=10'], {
        log: (line) => lines.push(line),
      });

      expect(whereSpy).toHaveBeenCalledTimes(1);
      expect(lines[0]).toContain('1 event(s)');
      expect(lines[0]).toContain('aggregate=ranking');
    });
  });

  describe('recoverOutbox', () => {
    it('sets both failedAt and dlqReason when discarding a live/pending event', async () => {
      const setPayloads: Array<Record<string, unknown>> = [];
      const mockDb = {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: jest.fn().mockResolvedValue([makeRow({ failedAt: null, processedAt: null })]),
            }),
          }),
        }),
        update: () => ({
          set: (values: Record<string, unknown>) => {
            setPayloads.push(values);
            return {
              where: () => ({
                returning: jest.fn().mockResolvedValue([{ eventId: SAMPLE_UUID }]),
              }),
            };
          },
        }),
      } as unknown as CliDb;

      const lines: string[] = [];
      await recoverOutbox(
        mockDb,
        'discard',
        [`--event-id=${SAMPLE_UUID}`, '--reason=invalid recipient'],
        { log: (line) => lines.push(line) },
        '2026-02-01T00:00:00.000Z',
      );

      expect(setPayloads).toHaveLength(1);
      expect(setPayloads[0]).toHaveProperty('failedAt');
      expect(setPayloads[0].dlqReason).toBe('discarded_by_operator:invalid recipient');
      expect(lines[0]).toContain('discarded with reason: invalid recipient');
    });

    it('refuses to discard an already processed event', async () => {
      const mockDb = {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: jest
                .fn()
                .mockResolvedValue([makeRow({ processedAt: '2026-01-01T01:00:00.000Z' })]),
            }),
          }),
        }),
      } as unknown as CliDb;

      await expect(
        recoverOutbox(mockDb, 'discard', [`--event-id=${SAMPLE_UUID}`, '--reason=dup']),
      ).rejects.toThrow(/already processed/);
    });

    it('bounds --all bulk retry to the fetched candidate batch and logs cap hint', async () => {
      const fakeCandidates = Array.from({ length: OUTBOX_BULK_LIMIT }, (_, i) => ({
        eventId: `01950000-0000-7000-8000-${String(i).padStart(12, '0')}`,
      }));
      const updateWhereSpy = jest.fn().mockReturnValue({
        returning: jest.fn().mockResolvedValue(fakeCandidates),
      });

      const mockDb = {
        select: () => ({
          from: () => ({
            where: () => ({
              orderBy: () => ({
                limit: jest.fn().mockResolvedValue(fakeCandidates),
              }),
            }),
          }),
        }),
        update: () => ({
          set: () => ({
            where: updateWhereSpy,
          }),
        }),
      } as unknown as CliDb;

      const lines: string[] = [];
      await recoverOutbox(mockDb, 'retry', ['--all'], { log: (line) => lines.push(line) });

      expect(updateWhereSpy).toHaveBeenCalledTimes(1);
      expect(lines[0]).toContain(`re-queued ${OUTBOX_BULK_LIMIT} DLQ event(s)`);
      expect(lines[0]).toContain('batch cap reached');
    });
  });

  describe('cli-db production safety', () => {
    it('blocks production unless ALLOW_PROD_OUTBOX_OPERATIONS=true', () => {
      expect(() =>
        assertProductionSafety(ALLOW_PROD_OUTBOX_ENV_VAR, 'outbox operations', {
          NODE_ENV: 'production',
        }),
      ).toThrow(/Refusing to run outbox operations in production/);

      expect(() =>
        assertProductionSafety(ALLOW_PROD_OUTBOX_ENV_VAR, 'outbox operations', {
          NODE_ENV: 'production',
          [ALLOW_PROD_OUTBOX_ENV_VAR]: 'true',
        }),
      ).not.toThrow();
    });

    it('rejects missing or blank required env vars', () => {
      expect(() => requireEnv('DATABASE_URL', 'outbox operations', {})).toThrow(
        /DATABASE_URL is required/,
      );
      expect(() =>
        requireEnv('DATABASE_URL', 'outbox operations', { DATABASE_URL: '   ' }),
      ).toThrow(/DATABASE_URL is required/);
      expect(
        requireEnv('DATABASE_URL', 'outbox operations', {
          DATABASE_URL: 'postgres://localhost/db',
        }),
      ).toBe('postgres://localhost/db');
    });
  });
});

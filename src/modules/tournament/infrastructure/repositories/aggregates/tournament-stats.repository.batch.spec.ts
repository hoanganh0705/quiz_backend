import { TournamentStatsRepository } from './tournament-stats.repository';

type CapturedStmt = { text: string };

function makeMockDb(txResponses: Array<{ rows?: unknown[]; rowCount?: number }> = []) {
  const txStatements: CapturedStmt[] = [];
  let callIndex = 0;

  const flatten = (v: unknown): string => {
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) return '$';
    if (v instanceof Date) return '$';
    if (Array.isArray(v)) return v.map(flatten).join('');
    if (v && typeof v === 'object') {
      const cand = v as { query?: unknown; queryChunks?: unknown; value?: unknown; raw?: unknown };
      if (cand.raw !== undefined) return JSON.stringify(cand.raw);
      if (cand.query !== undefined) return flatten(cand.query);
      if (cand.queryChunks !== undefined) return flatten(cand.queryChunks);
      if (cand.value !== undefined) return flatten(cand.value);
    }
    return '';
  };

  const tx = {
    execute: jest.fn(async (stmt: unknown) => {
      txStatements.push({ text: flatten(stmt) });
      const res = txResponses[callIndex++] ?? { rowCount: 1, rows: [] };
      return { rowCount: res.rowCount ?? 1, rows: res.rows ?? [] };
    }),
  };

  const db = {
    execute: tx.execute,
    transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
  };

  return { db: db as unknown as object, txStatements };
}

function makeRepo(db: object) {
  return new TournamentStatsRepository(db as never);
}

describe('TournamentStatsRepository — finalizeTournament', () => {
  it('computes rankings without a redundant round_totals query and updates rank_final in batch', async () => {
    const { db, txStatements } = makeMockDb([
      { rows: [{ total: '2' }] },
      {
        rows: [
          { participant_id: 'p1', user_id: 'u1', rank: 1 },
          { participant_id: 'p2', user_id: 'u2', rank: 2 },
        ],
      },
      { rowCount: 2 },
      { rowCount: 1 },
    ]);
    const repo = makeRepo(db);

    const standings = await repo.finalizeTournament({
      tournamentId: 't1',
      nowIso: '2026-01-01T00:00:00.000Z',
    });

    expect(standings).toEqual([
      { userId: 'u1', rank: 1, totalParticipants: 2 },
      { userId: 'u2', rank: 2, totalParticipants: 2 },
    ]);

    const rankedStatements = txStatements.filter(
      (s) => s.text.includes('participant_id') && s.text.includes('ROW_NUMBER'),
    );
    expect(rankedStatements).toHaveLength(1);

    const batchRankUpdates = txStatements.filter(
      (s) => s.text.includes('UPDATE tournament_participants') && s.text.includes('rank_final'),
    );
    expect(batchRankUpdates).toHaveLength(1);
  });
});

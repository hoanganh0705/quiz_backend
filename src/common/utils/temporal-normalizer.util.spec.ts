import {
  isTemporalKey,
  normalizeIsoString,
  normalizeTemporalFields,
} from './temporal-normalizer.util';

describe('temporal-normalizer.util', () => {
  it('matches camelCase and snake_case temporal keys without matching English words ending in "at"', () => {
    expect(isTemporalKey('createdAt')).toBe(true);
    expect(isTemporalKey('created_at')).toBe(true);
    expect(isTemporalKey('startTime')).toBe(true);
    expect(isTemporalKey('lastUpdated')).toBe(true);
    expect(isTemporalKey('snapshotDate')).toBe(true);

    expect(isTemporalKey('format')).toBe(false);
    expect(isTemporalKey('chat')).toBe(false);
    expect(isTemporalKey('seat')).toBe(false);
    expect(isTemporalKey('stat')).toBe(false);
  });

  it('normalizes full Postgres and ISO timestamps while leaving date-only and bare numbers untouched', () => {
    expect(normalizeIsoString('2026-07-14 10:30:19.156+00')).toBe('2026-07-14T10:30:19.156Z');
    expect(normalizeIsoString('2026-07-14T10:30:00Z')).toBe('2026-07-14T10:30:00.000Z');
    expect(normalizeIsoString('2026-06-30')).toBe('2026-06-30');
    expect(normalizeIsoString('1')).toBe('1');
    expect(normalizeIsoString('2026')).toBe('2026');
  });

  it('does not corrupt non-temporal keys or date-only fields during object normalization', () => {
    const output = normalizeTemporalFields({
      createdAt: '2026-07-14 10:30:19.156+00',
      snapshotDate: '2026-06-30',
      format: '2026',
      seat: '1',
    });

    expect(output).toEqual({
      createdAt: '2026-07-14T10:30:19.156Z',
      snapshotDate: '2026-06-30',
      format: '2026',
      seat: '1',
    });
  });
});

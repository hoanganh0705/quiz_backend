import { parseDurationToSeconds } from './duration.util';

describe('parseDurationToSeconds', () => {
  it('parses bare seconds and s/m/h/d suffixes', () => {
    expect(parseDurationToSeconds('60', 'TTL')).toBe(60);
    expect(parseDurationToSeconds('30s', 'TTL')).toBe(30);
    expect(parseDurationToSeconds('15m', 'TTL')).toBe(900);
    expect(parseDurationToSeconds('2h', 'TTL')).toBe(7200);
    expect(parseDurationToSeconds('7d', 'TTL')).toBe(604_800);
  });

  it('trims whitespace and handles uppercase units', () => {
    expect(parseDurationToSeconds('  10M  ', 'TTL')).toBe(600);
  });

  it('rejects zero and non-positive durations', () => {
    expect(() => parseDurationToSeconds('0', 'TTL')).toThrow(/positive duration/i);
    expect(() => parseDurationToSeconds('0s', 'TTL')).toThrow(/positive duration/i);
    expect(() => parseDurationToSeconds('-5s', 'TTL')).toThrow(/invalid format/i);
  });

  it('rejects invalid formats and unsupported units', () => {
    expect(() => parseDurationToSeconds('', 'TTL')).toThrow(/invalid format/i);
    expect(() => parseDurationToSeconds('10w', 'TTL')).toThrow(/invalid format/i);
    expect(() => parseDurationToSeconds('abc', 'TTL')).toThrow(/invalid format/i);
  });
});

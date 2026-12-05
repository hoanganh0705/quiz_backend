import {
  parseBooleanEnv,
  parseCorsOrigins,
  parseNonNegativeIntEnv,
  parseOptionalBooleanEnv,
  parsePositiveIntEnv,
  parseRedisKeyPrefixEnv,
} from './env.parsers';

describe('env.parsers', () => {
  it('parsePositiveIntEnv returns fallback on empty/undefined and rejects <= 0', () => {
    expect(parsePositiveIntEnv(undefined, 5)).toBe(5);
    expect(parsePositiveIntEnv('  ', 5)).toBe(5);
    expect(parsePositiveIntEnv('42', 5)).toBe(42);
    expect(() => parsePositiveIntEnv('0', 5, 'X')).toThrow(/X must be a positive integer/);
    expect(() => parsePositiveIntEnv('-1', 5, 'X')).toThrow(/X must be a positive integer/);
  });

  it('parseNonNegativeIntEnv accepts 0 and rejects negatives', () => {
    expect(parseNonNegativeIntEnv(undefined, 10)).toBe(10);
    expect(parseNonNegativeIntEnv('0', 10)).toBe(0);
    expect(() => parseNonNegativeIntEnv('-1', 10, 'Y')).toThrow(/Y must be a non-negative integer/);
  });

  it('parseBooleanEnv and parseOptionalBooleanEnv handle true/1/yes and false/0/no', () => {
    expect(parseBooleanEnv('true', false)).toBe(true);
    expect(parseBooleanEnv('1', false)).toBe(true);
    expect(parseBooleanEnv('YES', false)).toBe(true);
    expect(parseBooleanEnv('false', true)).toBe(false);
    expect(parseBooleanEnv('0', true)).toBe(false);
    expect(parseBooleanEnv('no', true)).toBe(false);
    expect(parseOptionalBooleanEnv(undefined)).toBeUndefined();
    expect(parseOptionalBooleanEnv('false')).toBe(false);
    expect(() => parseBooleanEnv('maybe', false, 'FLAG')).toThrow(/FLAG must be a boolean/);
  });

  it('parseCorsOrigins splits, trims, and removes empty entries', () => {
    expect(parseCorsOrigins(' http://a.com , , https://b.com ')).toEqual([
      'http://a.com',
      'https://b.com',
    ]);
    expect(parseCorsOrigins(undefined)).toEqual([]);
  });

  it('parseRedisKeyPrefixEnv enforces non-empty prefix in production and defaults in dev/test', () => {
    expect(parseRedisKeyPrefixEnv(undefined, 'development')).toBe('dev:');
    expect(parseRedisKeyPrefixEnv(undefined, 'test')).toBe('test:');
    expect(() => parseRedisKeyPrefixEnv(undefined, 'production')).toThrow(/production/);
    expect(() => parseRedisKeyPrefixEnv('prod env:', 'production')).toThrow(/whitespace/);
    expect(parseRedisKeyPrefixEnv('prod:', 'production')).toBe('prod:');
  });
});

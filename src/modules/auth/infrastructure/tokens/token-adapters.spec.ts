import type { JwtService } from '@nestjs/jwt';
import type { IdGeneratorPort } from '@/common/utils/id-generator';
import type { TokenConfig } from '../../config/token.config';
import { InvalidRefreshTokenError } from '../../domain/errors';
import { CryptoAdapter } from './crypto.adapter';
import { JwtTokenAdapter } from './jwt-token.adapter';

describe('CryptoAdapter', () => {
  const adapter = new CryptoAdapter();

  describe('hmacSha256', () => {
    it('returns a deterministic 64-char hex digest sensitive to both payload and secret', () => {
      const h1 = adapter.hmacSha256('otp-1:user-1:004219', 'secret-a');
      const h2 = adapter.hmacSha256('otp-1:user-1:004219', 'secret-a');
      const h3 = adapter.hmacSha256('otp-1:user-1:004219', 'secret-b');
      const h4 = adapter.hmacSha256('otp-2:user-1:004219', 'secret-a');

      expect(h1).toMatch(/^[0-9a-f]{64}$/);
      expect(h1).toBe(h2);
      expect(h1).not.toBe(h3);
      expect(h1).not.toBe(h4);
    });
  });

  describe('timingSafeEqualHex', () => {
    it('returns true for equal valid hex strings (case-insensitive)', () => {
      const digest = adapter.hmacSha256('payload', 'secret');
      expect(adapter.timingSafeEqualHex(digest, digest)).toBe(true);
      expect(adapter.timingSafeEqualHex(digest, digest.toUpperCase())).toBe(true);
    });

    it('returns false for unequal valid hex strings of the same length', () => {
      const a = adapter.hmacSha256('payload-1', 'secret');
      const b = adapter.hmacSha256('payload-2', 'secret');
      expect(adapter.timingSafeEqualHex(a, b)).toBe(false);
    });

    it('returns false without throwing for unequal byte lengths', () => {
      expect(() => adapter.timingSafeEqualHex('abcd', 'abcdef')).not.toThrow();
      expect(adapter.timingSafeEqualHex('abcd', 'abcdef')).toBe(false);
    });

    it('returns false without throwing for malformed hex, odd length, or empty strings', () => {
      expect(adapter.timingSafeEqualHex('', '')).toBe(false);
      expect(adapter.timingSafeEqualHex('abc', 'abc')).toBe(false);
      expect(adapter.timingSafeEqualHex('zzzz', 'zzzz')).toBe(false);
      expect(adapter.timingSafeEqualHex('ab cd', 'ab cd')).toBe(false);
      expect(adapter.timingSafeEqualHex(null as unknown as string, 'abcd')).toBe(false);
      expect(adapter.timingSafeEqualHex('abcd', undefined as unknown as string)).toBe(false);
    });
  });
});

describe('JwtTokenAdapter', () => {
  const tokenConfig = {
    access: {
      secret: 'access-secret',
      expiresInSeconds: 900,
      issuer: 'quiz-api',
      audience: 'quiz-app',
    },
    refresh: {
      secret: 'refresh-secret',
      expiresInSeconds: 604800,
      issuer: 'quiz-api',
      audience: 'quiz-app',
    },
  } as unknown as TokenConfig;

  const identity = {
    userId: 'user-1',
    username: 'alice',
    email: 'alice@example.com',
    role: 'user' as const,
  };

  let jwtService: jest.Mocked<Pick<JwtService, 'signAsync' | 'verifyAsync'>>;
  let idGenerator: jest.Mocked<IdGeneratorPort>;
  let adapter: JwtTokenAdapter;

  beforeEach(() => {
    jwtService = {
      signAsync: jest.fn(),
      verifyAsync: jest.fn(),
    };
    idGenerator = {
      generate: jest.fn().mockReturnValue('jti-123'),
    };
    adapter = new JwtTokenAdapter(jwtService as unknown as JwtService, tokenConfig, idGenerator);
  });

  it('embeds sessionId in both tokens and honors custom refreshExpiresInSeconds', async () => {
    jwtService.signAsync
      .mockResolvedValueOnce('signed-access')
      .mockResolvedValueOnce('signed-refresh');

    const result = await adapter.issueTokens(identity, 'sess-42', 2592000);

    expect(result).toEqual({
      accessToken: 'signed-access',
      refreshToken: 'signed-refresh',
      refreshTokenJti: 'jti-123',
    });

    expect(jwtService.signAsync).toHaveBeenNthCalledWith(
      1,
      { sub: 'user-1', role: 'user', sessionId: 'sess-42' },
      {
        secret: 'access-secret',
        expiresIn: 900,
        issuer: 'quiz-api',
        audience: 'quiz-app',
      },
    );

    expect(jwtService.signAsync).toHaveBeenNthCalledWith(
      2,
      { sub: 'user-1', jti: 'jti-123', sessionId: 'sess-42' },
      {
        secret: 'refresh-secret',
        expiresIn: 2592000,
        issuer: 'quiz-api',
        audience: 'quiz-app',
      },
    );
  });

  it('throws InvalidRefreshTokenError when JWT verification fails', async () => {
    jwtService.verifyAsync.mockRejectedValue(new Error('jwt expired'));

    await expect(adapter.verifyRefreshToken('bad-token')).rejects.toBeInstanceOf(
      InvalidRefreshTokenError,
    );
  });

  it('throws InvalidRefreshTokenError when decoded refresh payload is malformed', async () => {
    jwtService.verifyAsync.mockResolvedValue({ sub: 'user-1' });

    await expect(adapter.verifyRefreshToken('malformed-token')).rejects.toBeInstanceOf(
      InvalidRefreshTokenError,
    );
  });

  it('returns null from tryVerifyRefreshToken on invalid tokens', async () => {
    jwtService.verifyAsync.mockRejectedValue(new Error('invalid signature'));

    await expect(adapter.tryVerifyRefreshToken('bad-token')).resolves.toBeNull();
  });
});

import { InvalidRefreshTokenError } from '../../domain/errors';
import { JwtTokenAdapter } from './jwt-token.adapter';

import type { JwtService } from '@nestjs/jwt';
import type { IdGeneratorPort } from '@/common/utils/id-generator';
import type { TokenConfig } from '../../config/token.config';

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

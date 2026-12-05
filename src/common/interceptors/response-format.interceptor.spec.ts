import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PinoLogger } from 'nestjs-pino';
import { firstValueFrom, of } from 'rxjs';
import { SKIP_RESPONSE_ENVELOPE_KEY } from '@/common/decorators/skip-response-envelope.decorator';
import { ResponseFormatInterceptor } from './response-format.interceptor';

const makeLogger = (): PinoLogger =>
  ({
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
    error: jest.fn(),
  }) as unknown as PinoLogger;

const makeHttpContext = (handler = () => undefined, cls = class {}): ExecutionContext =>
  ({
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({
      getResponse: () => ({ headersSent: false, writableEnded: false }),
    }),
  }) as unknown as ExecutionContext;

describe('ResponseFormatInterceptor', () => {
  it('wraps plain objects in { data, meta } by default', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const interceptor = new ResponseFormatInterceptor(makeLogger(), reflector);

    const result = await firstValueFrom(
      interceptor.intercept(makeHttpContext(), { handle: () => of({ ok: true }) }),
    );

    expect(result).toEqual({
      data: { ok: true },
      meta: { timestamp: expect.any(String) as string },
    });
  });

  it('bypasses envelope wrapping when @SkipResponseEnvelope() metadata is present', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockImplementation((key: string) => {
        return key === SKIP_RESPONSE_ENVELOPE_KEY;
      }),
    } as unknown as Reflector;
    const interceptor = new ResponseFormatInterceptor(makeLogger(), reflector);

    const payload = { success: true };
    const result = await firstValueFrom(
      interceptor.intercept(makeHttpContext(), { handle: () => of(payload) }),
    );

    expect(result).toBe(payload);
  });
});

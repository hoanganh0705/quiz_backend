import {
  ArgumentsHost,
  Catch,
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { WsException } from '@nestjs/websockets';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { BaseDomainException } from '@/common/errors/base-domain.exception';

interface WsClient {
  emit(event: string, data: unknown): void;
}

@Injectable()
@Catch()
export class WsExceptionFilter {
  constructor(
    @InjectPinoLogger(WsExceptionFilter.name)
    private readonly logger: PinoLogger,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const client = host.switchToWs().getClient<WsClient>();
    const data = host.switchToWs().getData<unknown>();

    if (exception instanceof UnauthorizedException) {
      this.logger.warn({
        event: 'ws_unauthorized',
        message: exception.message,
        payloadType: typeof data,
      });
      client.emit('error', { code: 'UNAUTHORIZED', message: 'Authentication required' });
      return;
    }

    if (exception instanceof BaseDomainException) {
      this.logger.warn({
        event: 'ws_domain_error',
        code: exception.code,
        message: exception.message,
      });
      client.emit('error', { code: exception.code, message: exception.message });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      const rawMessage =
        typeof response === 'string'
          ? response
          : ((response as { message?: string | string[] }).message ?? exception.message);
      const message = Array.isArray(rawMessage) ? rawMessage.join('; ') : rawMessage;
      this.logger.warn({
        event: 'ws_http_error',
        status,
        message,
      });
      client.emit('error', { code: `HTTP_${status}`, message });
      return;
    }

    if (exception instanceof WsException) {
      const err = exception.getError();
      const errObj =
        typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : null;
      const code = errObj && 'code' in errObj ? errObj.code : 'WS_ERROR';
      const message =
        errObj && 'message' in errObj
          ? errObj.message
          : typeof err === 'string'
            ? err
            : exception.message;
      const retryAfterMs =
        errObj && typeof errObj.retryAfterMs === 'number' ? errObj.retryAfterMs : undefined;
      this.logger.warn({
        event: 'ws_exception',
        code,
        message,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      });
      client.emit('error', {
        code,
        message,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      });
      return;
    }

    this.logger.error({
      event: 'ws_unhandled_error',
      error: exception instanceof Error ? exception.message : String(exception),
      stack: exception instanceof Error ? exception.stack : undefined,
    });
    client.emit('error', { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' });
  }
}

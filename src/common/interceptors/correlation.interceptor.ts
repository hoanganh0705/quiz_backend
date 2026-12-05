/**
 * Correlation Interceptor
 *
 * Extracts the `x-correlation-id` header (or generates a UUID) at the entry point
 * of every request and stores it in `correlationIdStorage`.
 *
 * The correlation ID is then available to all downstream code (services, repositories)
 * via `getCorrelationId()`. NestJS pino child loggers automatically include it
 * when the interceptor assigns it via `pino.assign()`.
 */

import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';

import { PinoLogger } from 'nestjs-pino';
import { Observable } from 'rxjs';

import { correlationIdStorage, getCorrelationId } from './correlation-id';
import { CORRELATION_ID_HEADER, sanitizeCorrelationId } from './correlation-id-validator';

import type { Request, Response } from 'express';

@Injectable()
export class CorrelationInterceptor implements NestInterceptor {
  constructor(private readonly logger: PinoLogger) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      const client =
        context.getType() === 'ws'
          ? context.switchToWs().getClient<{ handshake?: { headers?: Record<string, unknown> } }>()
          : undefined;
      const rawHeader = client?.handshake?.headers?.[CORRELATION_ID_HEADER];
      const incoming = typeof rawHeader === 'string' ? rawHeader : undefined;
      const correlationId = sanitizeCorrelationId(incoming);
      return this.runInCorrelationScope(correlationId, next);
    }

    // If CorrelationMiddleware already established an HTTP correlation scope, reuse it.
    const existing = getCorrelationId();
    if (existing) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<Request | undefined>();
    const rawHeader = request?.headers?.[CORRELATION_ID_HEADER];
    const incoming = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const correlationId = sanitizeCorrelationId(incoming);

    const response = context.switchToHttp().getResponse<Response | undefined>();
    if (response && typeof response.setHeader === 'function') {
      response.setHeader(CORRELATION_ID_HEADER, correlationId);
    }

    try {
      this.logger.assign({ correlationId });
    } catch {
      // Out of request scope
    }

    return this.runInCorrelationScope(correlationId, next);
  }

  /**
   * Wrap subscription inside `correlationIdStorage.run` so downstream `defer()`
   * interceptors (such as `TransactionalInterceptor`) and async handlers retain
   * the correlation ID for the full Observable lifecycle.
   */
  private runInCorrelationScope(correlationId: string, next: CallHandler): Observable<unknown> {
    return new Observable((subscriber) => {
      let innerSub: { unsubscribe(): void } | undefined;
      correlationIdStorage.run({ correlationId }, () => {
        innerSub = next.handle().subscribe(subscriber);
      });
      return () => {
        innerSub?.unsubscribe();
      };
    });
  }
}

export { getCorrelationId };

import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Inject,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { catchError, finalize, Observable, tap } from 'rxjs';
import type { Request, Response } from 'express';
import {
  TRACING_PROVIDER,
  type Span,
  type SpanContext,
  type TracingProvider,
} from '@/core/observability/tracing.provider';
import { getCorrelationId } from '@/common/interceptors/correlation-id';

const TRACEPARENT_HEADER = 'traceparent';

const parseTraceparent = (header: string | undefined): SpanContext | null => {
  if (!header) return null;
  const parts = header.split('-');
  if (parts.length !== 4) return null;
  const [, traceId, spanId] = parts;
  if (!/^[0-9a-f]{32}$/.test(traceId)) return null;
  if (!/^[0-9a-f]{16}$/.test(spanId)) return null;
  return { traceId, spanId };
};

const stripQueryString = (url: string): string => {
  const idx = url.indexOf('?');
  return idx >= 0 ? url.slice(0, idx) : url;
};

@Injectable()
export class HttpTracingInterceptor implements NestInterceptor {
  constructor(
    @Inject(TRACING_PROVIDER)
    private readonly tracing: TracingProvider,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<Request & { route?: { path?: string } }>();
    const res = http.getResponse<Response>();

    const parent = parseTraceparent(req.headers[TRACEPARENT_HEADER] as string | undefined);

    const routePath = (req.route?.path as string | undefined) ?? req.path ?? 'unknown';

    const correlationId = getCorrelationId();

    const span = this.tracing.startSpan(`HTTP ${req.method ?? 'UNKNOWN'} ${routePath}`, {
      kind: 'server',
      parent: parent ?? undefined,
      attributes: {
        'http.method': String(req.method ?? 'UNKNOWN'),
        'http.route': routePath,
        'http.url': stripQueryString(req.originalUrl ?? req.url ?? ''),
        'http.user_agent': String(req.headers['user-agent'] ?? ''),
        ...(correlationId ? { 'correlation.id': correlationId } : {}),
      },
    });

    let settled = false;
    const settle = (statusCode: number | undefined): void => {
      if (settled) return;
      settled = true;
      finalizeSpan(span, this.tracing, statusCode);
    };

    const spanContext: SpanContext = { traceId: span.traceId, spanId: span.spanId };
    return this.tracing.runWithSpanContext(spanContext, () =>
      next.handle().pipe(
        tap(() => {
          settle(res.statusCode);
        }),
        catchError((error: unknown) => {
          const statusCode = error instanceof HttpException ? error.getStatus() : 500;
          this.tracing.recordException(span, error);
          settle(statusCode);
          // Re-throw so the global exception filter handles it.
          throw error;
        }),
        finalize(() => {
          // Ensure active span is always ended even if client aborts or stream completes empty.
          settle(res.statusCode);
        }),
      ),
    );
  }
}

const finalizeSpan = (
  span: Span,
  tracing: TracingProvider,
  statusCode: number | undefined,
): void => {
  span.attributes['http.status_code'] = statusCode ?? 0;
  span.attributes['http.status_class'] =
    statusCode === undefined ? 'unknown' : `${Math.floor(statusCode / 100)}xx`;
  tracing.endSpan(span, statusCode !== undefined && statusCode < 500 ? 'ok' : 'error');
};

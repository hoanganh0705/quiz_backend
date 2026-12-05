import { Injectable, type NestMiddleware } from '@nestjs/common';

import { PinoLogger } from 'nestjs-pino';

import { correlationIdStorage } from './correlation-id';
import { CORRELATION_ID_HEADER, sanitizeCorrelationId } from './correlation-id-validator';

import type { NextFunction, Request, Response } from 'express';

/**
 * Express middleware that establishes `correlationIdStorage` at the very start
 * of every HTTP request — BEFORE global guards (`ThrottlerGuard`, `JwtGuard`,
 * `PermissionsGuard`), interceptors, pipes, and `GlobalExceptionFilter`.
 */
@Injectable()
export class CorrelationMiddleware implements NestMiddleware {
  constructor(private readonly logger: PinoLogger) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const rawHeader = req.headers[CORRELATION_ID_HEADER];
    const incoming = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const correlationId = sanitizeCorrelationId(incoming);

    if (typeof res.setHeader === 'function') {
      res.setHeader(CORRELATION_ID_HEADER, correlationId);
    }

    try {
      this.logger.assign({ correlationId });
    } catch {
      // Out of request scope
    }

    correlationIdStorage.run({ correlationId }, () => {
      next();
    });
  }
}

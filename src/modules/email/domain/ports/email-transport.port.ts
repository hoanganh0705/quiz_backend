import { createHash } from 'node:crypto';

import { CircuitOpenError } from '@/common/resilience/circuit-breaker';

export const EMAIL_TRANSPORT_PORT = Symbol('EMAIL_TRANSPORT_PORT');

export interface EmailSendRequest {
  to: string;
  subject: string;
  html: string;
  idempotencyKey?: string;
}

export interface EmailTransportPort {
  send(request: EmailSendRequest): Promise<void>;
}

export class EmailTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Email sending timed out after ${timeoutMs}ms`);
    this.name = 'EmailTimeoutError';
  }
}

export class EmailProviderError extends Error {
  readonly statusCode: number | null;
  readonly providerCode: string;
  readonly retryable: boolean;

  constructor(params: {
    message: string;
    statusCode: number | null;
    providerCode: string;
    retryable: boolean;
  }) {
    super(params.message);
    this.name = 'EmailProviderError';
    this.statusCode = params.statusCode;
    this.providerCode = params.providerCode;
    this.retryable = params.retryable;
  }
}

export const hashEmailToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export const classifyEmailError = (error: unknown): string => {
  if (error instanceof CircuitOpenError) return 'circuit_open';
  if (error instanceof EmailTimeoutError) return 'timeout';
  if (error instanceof EmailProviderError) {
    return error.retryable ? 'provider_error' : 'provider_permanent_error';
  }
  if (error instanceof Error) {
    if (error.name === 'CircuitOpenError') return 'circuit_open';
    if (error.message.includes('timed out')) return 'timeout';
  }
  return 'provider_error';
};

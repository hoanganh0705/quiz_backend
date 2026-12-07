import { UnrecoverableError } from 'bullmq';

import { EmailProviderError } from '../domain/ports/email-transport.port';
import { EmailResilienceRunner } from '../resilience/email-resilience.runner';

import { ResendEmailTransport } from './resend-email.transport';

import type { PinoLogger } from 'nestjs-pino';
import type { Resend } from 'resend';
import type { EmailConfig } from '@/core/config';

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
    fatal: jest.fn(),
  }) as unknown as PinoLogger;

const makeEmailConfig = (failureThreshold = 2): EmailConfig => ({
  provider: 'resend',
  fromAddress: 'noreply@example.com',
  fromName: 'QuizApp',
  resendApiKey: 're_test_key',
  sendTimeoutMs: 5_000,
  queueConcurrency: 5,
  nodeEnv: 'test',
  circuitBreaker: { failureThreshold, resetTimeoutMs: 30_000 },
});

describe('ResendEmailTransport', () => {
  it('forwards idempotencyKey and strips CR/LF from subject headers', async () => {
    const sendMock = jest.fn().mockResolvedValue({ data: { id: 'em-1' }, error: null });
    const resend = { emails: { send: sendMock } } as unknown as Resend;
    const cfg = makeEmailConfig();
    const resilience = new EmailResilienceRunner(cfg, makeLogger());
    const transport = new ResendEmailTransport(cfg, resend, resilience);

    await transport.send({
      to: 'user@example.com',
      subject: 'Hello\r\nBcc: attacker@evil.com',
      html: '<p>Hi</p>',
      idempotencyKey: 'idem-1',
    });

    expect(sendMock).toHaveBeenCalledWith(
      {
        from: 'QuizApp <noreply@example.com>',
        to: 'user@example.com',
        subject: 'Hello Bcc: attacker@evil.com',
        html: '<p>Hi</p>',
      },
      expect.objectContaining({ idempotencyKey: 'idem-1' }),
    );
  });

  it('throws UnrecoverableError for permanent 4xx errors without tripping the circuit breaker', async () => {
    const sendMock = jest.fn().mockResolvedValue({
      data: null,
      error: { statusCode: 422, name: 'validation_error', message: 'Invalid email address' },
    });
    const resend = { emails: { send: sendMock } } as unknown as Resend;
    const cfg = makeEmailConfig(2);
    const resilience = new EmailResilienceRunner(cfg, makeLogger());
    const transport = new ResendEmailTransport(cfg, resend, resilience);

    await expect(
      transport.send({ to: 'bad', subject: 'Test', html: '<p>x</p>' }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(
      transport.send({ to: 'bad', subject: 'Test', html: '<p>x</p>' }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(
      transport.send({ to: 'bad', subject: 'Test', html: '<p>x</p>' }),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    expect(resilience.getCircuitState()).toBe('closed');
  });

  it('throws retryable EmailProviderError for 5xx errors and trips the circuit breaker', async () => {
    const sendMock = jest.fn().mockResolvedValue({
      data: null,
      error: { statusCode: 503, name: 'internal_server_error', message: 'Upstream unavailable' },
    });
    const resend = { emails: { send: sendMock } } as unknown as Resend;
    const cfg = makeEmailConfig(2);
    const resilience = new EmailResilienceRunner(cfg, makeLogger());
    const transport = new ResendEmailTransport(cfg, resend, resilience);

    await expect(
      transport.send({ to: 'a@b.c', subject: 'Test', html: '<p>x</p>' }),
    ).rejects.toBeInstanceOf(EmailProviderError);
    await expect(
      transport.send({ to: 'a@b.c', subject: 'Test', html: '<p>x</p>' }),
    ).rejects.toBeInstanceOf(EmailProviderError);

    expect(resilience.getCircuitState()).toBe('open');
  });
});

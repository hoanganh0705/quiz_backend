import { Module } from '@nestjs/common';

import { Queue } from 'bullmq';
import { Resend } from 'resend';

import { emailConfig, redisConfig } from '@/core/config';
import { DatabaseModule } from '@/core/database/database.module';
import { createBullMqConnectionOptions, createBullMqPrefix } from '@/core/queues/bullmq.config';

import { EMAIL_TRANSPORT_PORT } from './domain/ports/email-transport.port';
import { EMAIL_QUEUE_NAME, EMAIL_QUEUE_TOKENS } from './email.constants';
import { EmailProcessor } from './email.processor';
import { EmailService } from './email.service';
import { PasswordResetEmailHandler } from './handlers/password-reset.handler';
import { PaymentReceiptEmailHandler } from './handlers/payment-receipt.handler';
import { VerificationEmailHandler } from './handlers/verification.handler';
import { ResendEmailTransport } from './infrastructure/resend-email.transport';
import { EmailResilienceRunner } from './resilience/email-resilience.runner';

import type { ConnectionOptions } from 'bullmq';
import type { EmailConfig, RedisConfig } from '@/core/config';

@Module({
  imports: [DatabaseModule],
  providers: [
    {
      provide: EMAIL_QUEUE_TOKENS.CONNECTION,
      inject: [redisConfig.KEY],
      useFactory: (redis: RedisConfig): ConnectionOptions => createBullMqConnectionOptions(redis),
    },
    {
      provide: EMAIL_QUEUE_TOKENS.QUEUE,
      inject: [EMAIL_QUEUE_TOKENS.CONNECTION, redisConfig.KEY],
      useFactory: (connection: ConnectionOptions, redis: RedisConfig): Queue => {
        return new Queue(EMAIL_QUEUE_NAME, {
          connection,
          prefix: createBullMqPrefix(redis),
        });
      },
    },
    {
      provide: EMAIL_QUEUE_TOKENS.RESEND_CLIENT,
      inject: [emailConfig.KEY],
      useFactory: (email: EmailConfig): Resend => {
        if (!email.resendApiKey) {
          throw new Error(
            'Email service is missing required configuration. Check server environment variables.',
          );
        }
        return new Resend(email.resendApiKey);
      },
    },
    EmailResilienceRunner,
    ResendEmailTransport,
    {
      provide: EMAIL_TRANSPORT_PORT,
      useExisting: ResendEmailTransport,
    },
    VerificationEmailHandler,
    PasswordResetEmailHandler,
    PaymentReceiptEmailHandler,
    EmailService,
    EmailProcessor,
  ],
  exports: [EmailService, EMAIL_QUEUE_TOKENS.QUEUE],
})
export class EmailModule {}

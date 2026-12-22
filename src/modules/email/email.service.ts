import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';

import { Queue } from 'bullmq';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DEFAULT_BULLMQ_JOB_OPTIONS } from '@/core/queues/bullmq.config';

import { createCorrelationId, getCorrelationId } from '@/common/interceptors/correlation-id';

import { EMAIL_JOB_NAMES, EMAIL_QUEUE_TOKENS } from './email.constants';

import type { EmailProvider } from '@/common/ports/email.provider';
import type {
  SendPasswordResetEmailJobData,
  SendPaymentReceiptEmailJobData,
  SendVerificationEmailJobData,
} from './email.types';

type EmailJobName =
  | typeof EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL
  | typeof EMAIL_JOB_NAMES.SEND_PASSWORD_RESET_EMAIL
  | typeof EMAIL_JOB_NAMES.SEND_PAYMENT_RECEIPT_EMAIL;

type EmailJobData =
  SendVerificationEmailJobData | SendPasswordResetEmailJobData | SendPaymentReceiptEmailJobData;

const ENQUEUE_ERROR_MESSAGES: Record<EmailJobName, string> = {
  [EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL]: 'Unable to queue verification email',
  [EMAIL_JOB_NAMES.SEND_PASSWORD_RESET_EMAIL]: 'Unable to queue password reset email',
  [EMAIL_JOB_NAMES.SEND_PAYMENT_RECEIPT_EMAIL]: 'Unable to queue payment receipt email',
};

/**
 * Tight retention and retry policy for 6-digit verification OTP jobs:
 * - `removeOnComplete: true` and `removeOnFail: true` ensure raw OTPs do not
 *   linger in Redis completed/failed sets. Failure diagnostics are recorded in
 *   structured Pino logs without the raw OTP.
 * - Bounded 3 attempts with 2s exponential backoff keep total retry duration
 *   well within the 10-minute OTP TTL.
 */
const VERIFICATION_OTP_JOB_OPTIONS = {
  attempts: 3,
  backoff: {
    type: 'exponential' as const,
    delay: 2_000,
  },
  removeOnComplete: true,
  removeOnFail: true,
} as const;

const PASSWORD_RESET_JOB_REMOVAL_POLICY = {
  removeOnComplete: true,
  removeOnFail: {
    age: 3_600,
    count: 500,
  },
} as const;

@Injectable()
export class EmailService implements EmailProvider, OnModuleDestroy {
  constructor(
    @Inject(EMAIL_QUEUE_TOKENS.QUEUE)
    private readonly emailQueue: Queue<EmailJobData>,
    @InjectPinoLogger(EmailService.name) private readonly logger: PinoLogger,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.emailQueue.close();
  }

  async enqueueVerificationEmail(
    email: string,
    otp: string,
    userId: string,
    otpId: string,
  ): Promise<void> {
    await this.enqueueJob(EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL, {
      email,
      otp,
      userId,
      otpId,
    });
  }

  async enqueuePasswordResetEmail(email: string, token: string, userId: string): Promise<void> {
    await this.enqueueJob(EMAIL_JOB_NAMES.SEND_PASSWORD_RESET_EMAIL, {
      email,
      token,
      userId,
    });
  }

  async enqueuePaymentReceiptEmail(
    payload: Omit<SendPaymentReceiptEmailJobData, 'correlationId'>,
    idempotencyJobId?: string,
  ): Promise<void> {
    await this.enqueueJob(EMAIL_JOB_NAMES.SEND_PAYMENT_RECEIPT_EMAIL, payload, idempotencyJobId);
  }

  private async enqueueJob(
    jobName: EmailJobName,
    payload: EmailJobData,
    jobId?: string,
  ): Promise<void> {
    const correlationId = getCorrelationId() ?? createCorrelationId();
    const data = { ...payload, correlationId } as EmailJobData;

    const jobPolicy =
      jobName === EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL
        ? VERIFICATION_OTP_JOB_OPTIONS
        : jobName === EMAIL_JOB_NAMES.SEND_PASSWORD_RESET_EMAIL
          ? PASSWORD_RESET_JOB_REMOVAL_POLICY
          : {};

    try {
      const job = await this.emailQueue.add(jobName, data, {
        ...DEFAULT_BULLMQ_JOB_OPTIONS,
        ...jobPolicy,
        ...(jobId ? { jobId } : {}),
      });
      this.logger.info({
        event: 'email_job_enqueued',
        jobId: job.id,
        jobName: job.name,
        userId: 'userId' in data ? data.userId : undefined,
        otpId: 'otpId' in data ? data.otpId : undefined,
        correlationId,
      });
    } catch (error) {
      this.logger.error({
        event: 'email_job_enqueue_failed',
        jobName,
        correlationId,
        message: error instanceof Error ? error.message : 'Unknown enqueue error',
      });
      throw new Error(ENQUEUE_ERROR_MESSAGES[jobName], { cause: error });
    }
  }
}

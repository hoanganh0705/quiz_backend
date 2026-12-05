import { registerAs } from '@nestjs/config';

export const DEFAULT_RETRY_QUEUE_DLQ_KEYS = {
  attempt: 'attempt:event_dead_letter',
  coin: 'coin:event_dead_letter',
  comment: 'comment:event_dead_letter',
} as const;

const readEnvKey = (envVar: string, fallback: string): string => {
  const raw = process.env[envVar];
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : fallback;
};

export const retryQueueConfig = registerAs('retryQueue', () => ({
  dlqKeys: {
    attempt: readEnvKey('RETRY_QUEUE_DLQ_ATTEMPT_KEY', DEFAULT_RETRY_QUEUE_DLQ_KEYS.attempt),
    coin: readEnvKey('RETRY_QUEUE_DLQ_COIN_KEY', DEFAULT_RETRY_QUEUE_DLQ_KEYS.coin),
    comment: readEnvKey('RETRY_QUEUE_DLQ_COMMENT_KEY', DEFAULT_RETRY_QUEUE_DLQ_KEYS.comment),
  },
}));

export type RetryQueueConfig = ReturnType<typeof retryQueueConfig>;

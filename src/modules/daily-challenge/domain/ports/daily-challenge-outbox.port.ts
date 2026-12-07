import type { DailyChallengeXpOutboxPayload } from '@/common/outbox/payload-schema';

export type { DailyChallengeXpOutboxPayload };

export const DAILY_CHALLENGE_OUTBOX_PORT = Symbol('DAILY_CHALLENGE_OUTBOX_PORT');

export interface DailyChallengeOutboxPort {
  scheduleXpOutbox(
    payload: DailyChallengeXpOutboxPayload,
    tx: unknown,
    nowIso: string,
  ): Promise<void>;
}

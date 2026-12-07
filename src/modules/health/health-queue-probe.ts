import { Inject, Injectable, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { EMAIL_QUEUE_TOKENS } from '@/modules/email/email.constants';
import { TOURNAMENT_QUEUE_TOKENS } from '@/modules/tournament/domain/ports';

import type {
  EmailQueueProbeDto,
  QueueProbeDto,
  TournamentQueueProbeDto,
} from './dto/health-status.dto';

interface BullmqClientLike {
  status?: string;
}

interface QueueLike {
  getJobCounts: (
    ...statuses: Array<'waiting' | 'active' | 'delayed' | 'failed'>
  ) => Promise<Record<string, number>>;
  getWorkers?: () => Promise<unknown[]>;
  client?: BullmqClientLike | Promise<BullmqClientLike>;
}

export interface QueueProbeWithStatus extends QueueProbeDto {
  readonly ok: boolean;
}

const EMPTY_QUEUE_PROBE: QueueProbeDto = Object.freeze({
  depth: 0,
  active: 0,
  waiting: 0,
  delayed: 0,
  failed: 0,
  stalled: 0,
  workerConnected: false,
});

const QUEUE_PROBE_TIMEOUT_MS = 2_500;

async function withProbeTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Queue probe timed out')),
          QUEUE_PROBE_TIMEOUT_MS,
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

@Injectable()
export class HealthQueueProbe {
  constructor(
    @Inject(EMAIL_QUEUE_TOKENS.QUEUE)
    private readonly emailQueue: QueueLike,
    @Optional()
    @Inject(TOURNAMENT_QUEUE_TOKENS.QUEUE)
    private readonly tournamentQueue?: QueueLike,
    @Optional()
    @InjectPinoLogger(HealthQueueProbe.name)
    private readonly logger?: PinoLogger,
  ) {}

  async probeEmailQueue(): Promise<EmailQueueProbeDto> {
    const { ok: _ok, ...dto } = await this.probeQueueWithStatus(this.emailQueue);
    return dto;
  }

  async probeEmailQueueWithStatus(): Promise<QueueProbeWithStatus> {
    return this.probeQueueWithStatus(this.emailQueue);
  }

  async probeTournamentQueue(): Promise<TournamentQueueProbeDto> {
    if (!this.tournamentQueue) {
      return { ...EMPTY_QUEUE_PROBE };
    }
    const { ok: _ok, ...dto } = await this.probeQueueWithStatus(this.tournamentQueue);
    return dto;
  }

  async probeTournamentQueueWithStatus(): Promise<QueueProbeWithStatus | null> {
    if (!this.tournamentQueue) {
      return null;
    }
    return this.probeQueueWithStatus(this.tournamentQueue);
  }

  private async probeQueueWithStatus(queue: QueueLike): Promise<QueueProbeWithStatus> {
    try {
      const counts = await withProbeTimeout(
        queue.getJobCounts('waiting', 'active', 'delayed', 'failed'),
      );
      const waiting = Number(counts.waiting ?? 0);
      const active = Number(counts.active ?? 0);
      const delayed = Number(counts.delayed ?? 0);
      const failed = Number(counts.failed ?? 0);

      let workerConnected = false;
      if (typeof queue.getWorkers === 'function') {
        const workers = await withProbeTimeout(queue.getWorkers());
        workerConnected = Array.isArray(workers) && workers.length > 0;
      } else {
        const client = await withProbeTimeout(Promise.resolve(queue.client));
        workerConnected = client !== undefined && client.status === 'ready';
      }

      return {
        ok: true,
        depth: waiting + active + delayed,
        active,
        waiting,
        delayed,
        failed,
        stalled: 0,
        workerConnected,
      };
    } catch (error) {
      this.logger?.warn({
        event: 'health_queue_probe_failed',
        message: error instanceof Error ? error.message : String(error),
      });
      return { ok: false, ...EMPTY_QUEUE_PROBE };
    }
  }
}

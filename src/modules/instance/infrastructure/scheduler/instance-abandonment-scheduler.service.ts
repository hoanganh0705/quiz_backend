import { Inject, Injectable, Optional, forwardRef, type OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { InstanceService } from '../../domain/instance.service';
import { QUIZ_INSTANCE_REPOSITORY_PORT, type QuizInstanceRepositoryPort } from '../../domain/ports';
import { InstanceApplicationService } from '../../application/instance.application.service';

@Injectable()
export class InstanceAbandonmentSchedulerService implements OnModuleInit {
  static readonly BATCH_SIZE = 50;
  static readonly PARALLELISM = 10;
  static readonly ABANDONMENT_TTL_MS = 5 * 60 * 1000; // 5 minutes

  static get CRON_EXPRESSION(): string {
    return (
      process.env['INSTANCE_ABANDONMENT_CRON_OVERRIDE']?.trim() || CronExpression.EVERY_30_SECONDS
    );
  }

  constructor(
    private readonly instanceService: InstanceService,
    @Inject(QUIZ_INSTANCE_REPOSITORY_PORT)
    private readonly instanceRepository: QuizInstanceRepositoryPort,
    @InjectPinoLogger(InstanceAbandonmentSchedulerService.name)
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(forwardRef(() => InstanceApplicationService))
    private readonly instanceAppService?: InstanceApplicationService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.handleAbandonedInstances();
    } catch (err) {
      this.logger.warn({
        event: 'instance_abandonment_on_init_failed',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  @Cron(InstanceAbandonmentSchedulerService.CRON_EXPRESSION)
  async handleAbandonedInstances(): Promise<void> {
    await this.finishExpiredRunningInstances();

    const cutoffIso = new Date(
      Date.now() - InstanceAbandonmentSchedulerService.ABANDONMENT_TTL_MS,
    ).toISOString();

    let abandoned: ReadonlyArray<{
      instanceId: string;
      version: number;
    }>;
    try {
      abandoned = await this.instanceRepository.findAbandonedInstances({
        cutoffIso,
        limit: InstanceAbandonmentSchedulerService.BATCH_SIZE,
      });
    } catch (error) {
      this.logger.error({
        event: 'instance_abandonment_scheduler_query_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    if (abandoned.length === 0) {
      return;
    }

    this.logger.info({
      event: 'instance_abandonment_scheduler_found',
      count: abandoned.length,
    });

    for (let i = 0; i < abandoned.length; i += InstanceAbandonmentSchedulerService.PARALLELISM) {
      const chunk = abandoned.slice(i, i + InstanceAbandonmentSchedulerService.PARALLELISM);
      await Promise.allSettled(chunk.map((row) => this.runAbandonment(row)));
    }
  }

  private async runAbandonment(row: { instanceId: string; version: number }): Promise<void> {
    try {
      if (this.instanceAppService) {
        const activeSockets = this.instanceAppService.getActiveRoomSocketCount(row.instanceId);
        if (activeSockets === 0) {
          await this.instanceRepository.disconnectPlayersByInstance(row.instanceId);
        }
      }

      const result = await this.instanceService.abandonInstanceByScheduler({
        instanceId: row.instanceId,
        expectedVersion: row.version,
      });
      if (result.abandoned) {
        this.logger.info({
          event: 'instance_abandoned_auto_closed',
          instanceId: row.instanceId,
          closedAt: result.closedAt,
        });
      } else {
        this.logger.debug({
          event: 'instance_abandonment_scheduler_skipped',
          instanceId: row.instanceId,
          reason: result.reason,
        });
      }
    } catch (error) {
      this.logger.error({
        event: 'instance_abandonment_scheduler_failed',
        instanceId: row.instanceId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async finishExpiredRunningInstances(): Promise<void> {
    if (!this.instanceRepository.findExpiredRunningInstances) {
      return;
    }

    let expired: ReadonlyArray<{ instanceId: string; version: number }>;
    try {
      expired = await this.instanceRepository.findExpiredRunningInstances({
        nowIso: new Date().toISOString(),
        limit: InstanceAbandonmentSchedulerService.BATCH_SIZE,
      });
    } catch (error) {
      this.logger.error({
        event: 'instance_expiration_scheduler_query_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    if (expired.length === 0) {
      return;
    }

    for (let i = 0; i < expired.length; i += InstanceAbandonmentSchedulerService.PARALLELISM) {
      const chunk = expired.slice(i, i + InstanceAbandonmentSchedulerService.PARALLELISM);
      await Promise.allSettled(
        chunk.map((row) => this.instanceService.finishInstance(row.instanceId, 'timeout')),
      );
    }
  }
}

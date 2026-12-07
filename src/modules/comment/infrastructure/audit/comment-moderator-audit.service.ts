import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { AuditLogService, type AuditExecutor } from '@/common/audit/audit-log.service';

import type {
  ModerationAuditParams,
  ModerationAuditPort,
  ModerationAuditTx,
} from '../../domain/ports/moderation-audit.port';

export const COMMENT_MODERATION_AUDIT_RETENTION_DAYS = 365;

@Injectable()
export class CommentModeratorAuditService implements ModerationAuditPort {
  constructor(
    @Inject(AuditLogService)
    private readonly auditLogService: AuditLogService,
    @InjectPinoLogger(CommentModeratorAuditService.name)
    private readonly logger: PinoLogger,
  ) {}

  async logInsideTx(tx: ModerationAuditTx, params: ModerationAuditParams): Promise<void> {
    await this.auditLogService.recordWithExecutor(tx as unknown as AuditExecutor, {
      eventType: 'moderator_action',
      domain: 'comment',
      action: params.action,
      actorId: params.actorId,
      retentionDays: COMMENT_MODERATION_AUDIT_RETENTION_DAYS,
      metadata: {
        action: params.action,
        targetType: params.targetType,
        targetId: params.targetId,
        actorRole: params.actorRole ?? null,
        reason: params.reason ?? null,
        result: params.result ?? null,
      },
    });

    this.logger.debug({
      event: 'moderator_action_audited_in_tx',
      actorId: params.actorId,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
    });
  }
}

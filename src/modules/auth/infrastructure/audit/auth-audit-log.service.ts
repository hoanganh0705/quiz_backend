import { Injectable } from '@nestjs/common';

import { AuditLogService, type AuditRecordInput } from '@/common/audit/audit-log.service';

import { SecurityConfig } from '../../config/security.config';

type AuthAuditRecordInput = {
  eventType: string;
  userId?: string;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
  createdAt?: string;
};

@Injectable()
export class AuthAuditLogService {
  constructor(
    private readonly securityConfig: SecurityConfig,
    private readonly auditLogService: AuditLogService,
  ) {}

  async record(input: AuthAuditRecordInput): Promise<void> {
    const forwarded: AuditRecordInput = {
      eventType: input.eventType,
      userId: input.userId,
      ipAddress: input.ipAddress ?? null,
      metadata: input.metadata,
      createdAt: input.createdAt,
      domain: 'auth',
      retentionDays: this.securityConfig.authAuditRetentionDays,
    };
    await this.auditLogService.record(forwarded);
  }
}

import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

import { AdminAuditSearchQueryDto } from './admin-audit-search-query.dto';

export type AuditExportFormat = 'csv' | 'json';

export class AdminAuditExportQueryDto extends AdminAuditSearchQueryDto {
  @ApiPropertyOptional({
    description: 'Export file format (csv or json). Defaults to csv.',
    enum: ['csv', 'json'],
    default: 'csv',
  })
  @IsOptional()
  @IsIn(['csv', 'json'])
  format?: AuditExportFormat = 'csv';
}

import {
  Controller,
  Get,
  NotFoundException,
  Optional,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';

import { AuditLogService } from '@/common/audit/audit-log.service';
import { Permissions } from '@/common/authorization/decorators/permissions.decorator';
import { Permission } from '@/common/authorization/permissions';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ApiResponse } from '@/common/responses/api-response';
import { ApiOkResource, ApiOkResourceList } from '@/common/swagger/api-ok';

import {
  AdminAuditSearchService,
  formatAuditRowsAsCsv,
} from './application/admin-audit-search.service';
import { AdminAuditExportQueryDto } from './dto/admin-audit-export-query.dto';
import { AdminAuditRowDto } from './dto/admin-audit-row.dto';
import { AdminAuditSearchQueryDto } from './dto/admin-audit-search-query.dto';

import type { Response } from 'express';
import type { JwtPayload } from '@/common/guards/jwt.guard';

@Controller('admin/audit')
@ApiTags('admin')
@ApiBearerAuth()
export class AdminAuditController {
  constructor(
    private readonly search: AdminAuditSearchService,
    @Optional() private readonly auditLog?: AuditLogService,
  ) {}

  @Get('search')
  @Permissions(Permission.AUDIT_READ)
  @ApiOkResourceList(AdminAuditRowDto, 'offset', {
    description: 'Paginated audit log rows.',
  })
  async searchAudit(@Query() query: AdminAuditSearchQueryDto) {
    const { items, page, limit, total } = await this.search.search(query);
    return ApiResponse.page(items, {
      kind: 'offset',
      page,
      limit,
      total,
      hasMore: page * limit < total,
    });
  }

  @Get('export')
  @Permissions(Permission.AUDIT_READ)
  @ApiOperation({ summary: 'Export matching audit log rows as CSV or JSON.' })
  @ApiProduces('text/csv', 'application/json')
  async exportAudit(
    @CurrentUser() admin: JwtPayload,
    @Query() query: AdminAuditExportQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const format = query.format === 'json' ? 'json' : 'csv';
    const rows = await this.search.exportRows(query);
    const dateSlug = new Date().toISOString().slice(0, 10);

    await this.auditLog?.record({
      eventType: 'admin.audit.exported',
      domain: 'auth',
      action: 'admin_export_audit_logs',
      actorId: admin.sub,
      metadata: {
        format,
        rowCount: rows.length,
        domainFilter: query.domain ?? null,
      },
    });

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Truncated', String(rows.length >= 5000));
    res.setHeader('Content-Disposition', `attachment; filename="audit-log-${dateSlug}.${format}"`);

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.send(JSON.stringify(rows, null, 2));
      return;
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send(formatAuditRowsAsCsv(rows));
  }

  @Get(':id')
  @Permissions(Permission.AUDIT_READ)
  @ApiOperation({ summary: 'Fetch a single audit log row by ID.' })
  @ApiOkResource(AdminAuditRowDto, {
    description: 'Single audit log entry.',
  })
  async getAuditEntry(@Param('id', new ParseUUIDPipe()) id: string) {
    const row = await this.search.findById(id);
    if (!row) {
      throw new NotFoundException('Audit log entry not found');
    }
    return ApiResponse.ok(row);
  }
}

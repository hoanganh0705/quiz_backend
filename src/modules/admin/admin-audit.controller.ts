import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';

import { Permissions } from '@/common/authorization/decorators/permissions.decorator';
import { Permission } from '@/common/authorization/permissions';
import { ApiResponse } from '@/common/responses/api-response';
import { ApiOkResourceList } from '@/common/swagger/api-ok';

import {
  AdminAuditSearchService,
  formatAuditRowsAsCsv,
} from './application/admin-audit-search.service';
import { AdminAuditExportQueryDto } from './dto/admin-audit-export-query.dto';
import { AdminAuditRowDto } from './dto/admin-audit-row.dto';
import { AdminAuditSearchQueryDto } from './dto/admin-audit-search-query.dto';

import type { Response } from 'express';

@Controller('admin/audit')
@ApiTags('admin')
@ApiBearerAuth()
export class AdminAuditController {
  constructor(private readonly search: AdminAuditSearchService) {}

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
  async exportAudit(@Query() query: AdminAuditExportQueryDto, @Res() res: Response): Promise<void> {
    const format = query.format === 'json' ? 'json' : 'csv';
    const rows = await this.search.exportRows(query);
    const dateSlug = new Date().toISOString().slice(0, 10);

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="audit-log-${dateSlug}.${format}"`);

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.send(JSON.stringify(rows, null, 2));
      return;
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send(formatAuditRowsAsCsv(rows));
  }
}

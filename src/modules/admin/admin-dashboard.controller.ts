import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '@/common/authorization/decorators/permissions.decorator';
import { Permission } from '@/common/authorization/permissions';
import { ApiResponse } from '@/common/responses/api-response';
import { ApiOkResource } from '@/common/swagger/api-ok';

import { AdminDashboardService } from './application/admin-dashboard.service';
import { AdminDashboardStatsDto } from './dto/admin-dashboard-stats.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminDashboardController {
  constructor(private readonly dashboardService: AdminDashboardService) {}

  @Get('stats')
  @Permissions(Permission.ADMIN_DASHBOARD_READ)
  @ApiOperation({ summary: 'Get platform-wide aggregate statistics for the admin dashboard.' })
  @ApiOkResource(AdminDashboardStatsDto, {
    description: 'Platform-wide aggregate dashboard statistics.',
  })
  async getStats() {
    const stats = await this.dashboardService.getStats();
    return ApiResponse.ok(stats);
  }
}

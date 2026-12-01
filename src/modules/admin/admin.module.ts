import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';

import { AdminAuditController } from './admin-audit.controller';
import { AdminDashboardController } from './admin-dashboard.controller';
import { AdminUserController } from './admin-user.controller';
import { AdminAuditSearchService } from './application/admin-audit-search.service';
import { AdminDashboardService } from './application/admin-dashboard.service';
import { AdminUserService } from './application/admin-user.service';
import { SoftDeletePurgeService } from './infrastructure/soft-delete-purge.service';

@Module({
  imports: [DatabaseModule],
  controllers: [AdminAuditController, AdminDashboardController, AdminUserController],
  providers: [
    AdminAuditSearchService,
    AdminDashboardService,
    AdminUserService,
    SoftDeletePurgeService,
  ],
  exports: [AdminUserService],
})
export class AdminModule {}

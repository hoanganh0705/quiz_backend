import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';

import { SupportService } from './application/support.service';
import { SupportController } from './transport/controller/support.controller';
import { SupportPresenter } from './transport/presenter/support.presenter';

@Module({
  imports: [DatabaseModule],
  controllers: [SupportController],
  providers: [SupportService, SupportPresenter],
  exports: [SupportService],
})
export class SupportModule {}

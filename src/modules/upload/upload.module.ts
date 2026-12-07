import { Module } from '@nestjs/common';

import { UploadApplicationService } from './application/upload.application.service';
import { UploadController } from './transport/controller/upload.controller';
import { UploadPresenter } from './transport/presenter/upload.presenter';

@Module({
  controllers: [UploadController],
  providers: [UploadApplicationService, UploadPresenter],
})
export class UploadModule {}

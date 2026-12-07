import { Injectable } from '@nestjs/common';

import { ApiResponse } from '@/common/responses/api-response';

import type { ApiResponseEnvelope } from '@/common/responses/api-response';
import type { BindUploadResponseDto } from '../../dto/response/bind-upload.response.dto';
import type { SignUploadResponseDto } from '../../dto/response/sign-upload.response.dto';
import type { UploadFileResponseDto } from '../../dto/response/upload-file.response.dto';

@Injectable()
export class UploadPresenter {
  upload(dto: UploadFileResponseDto): ApiResponseEnvelope<UploadFileResponseDto> {
    return ApiResponse.created(dto);
  }

  signUpload(dto: SignUploadResponseDto): ApiResponseEnvelope<SignUploadResponseDto> {
    return ApiResponse.created(dto);
  }

  bindUpload(dto: BindUploadResponseDto): ApiResponseEnvelope<BindUploadResponseDto> {
    return ApiResponse.ok(dto);
  }
}

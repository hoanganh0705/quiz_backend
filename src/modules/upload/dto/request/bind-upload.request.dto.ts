import { ApiProperty } from '@nestjs/swagger';

import { IsIn, IsString, Matches, MinLength } from 'class-validator';

import {
  STORAGE_PUBLIC_ID_INVALID_MESSAGE,
  STORAGE_PUBLIC_ID_PATTERN,
} from '@/common/utils/storage-public-id.util';

import { UPLOAD_PURPOSES } from './upload-file.request.dto';

import type { UploadPurposeLiteral } from './upload-file.request.dto';

export class BindUploadRequestDto {
  @ApiProperty({
    description:
      'The storage public_id returned by `POST /api/v1/uploads/sign` after uploading directly to R2.',
    example:
      'quiz-app/avatars/0d8e3a45-7d7a-71f0-9e2a-9b0d9e2c7f3b/0190f6a5-d2c4-7b3e-a8e9-2b9f7e2b8b1a',
  })
  @IsString()
  @MinLength(1)
  @Matches(STORAGE_PUBLIC_ID_PATTERN, { message: STORAGE_PUBLIC_ID_INVALID_MESSAGE })
  publicId!: string;

  @ApiProperty({
    description: 'Logical purpose this asset will be bound under.',
    enum: UPLOAD_PURPOSES,
    example: 'avatar',
  })
  @IsString()
  @IsIn(UPLOAD_PURPOSES, { message: 'purpose must be one of: avatar, quiz' })
  purpose!: UploadPurposeLiteral;
}

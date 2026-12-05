import { IsIn, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

import { UPLOAD_PURPOSES, type UploadPurposeLiteral } from './upload-file.request.dto';

export class BindUploadRequestDto {
  @ApiProperty({
    description:
      'The storage public_id returned by `POST /uploads/sign` after uploading directly to R2.',
    example:
      'quiz-app/avatars/0d8e3a45-7d7a-71f0-9e2a-9b0d9e2c7f3b/0190f6a5-d2c4-7b3e-a8e9-2b9f7e2b8b1a',
  })
  @IsString()
  @MinLength(1)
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

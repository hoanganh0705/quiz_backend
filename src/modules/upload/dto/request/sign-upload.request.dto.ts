import { IsIn, IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { UPLOAD_PURPOSES, type UploadPurposeLiteral } from './upload-file.request.dto';

export class SignUploadRequestDto {
  @ApiProperty({
    description: 'Logical purpose for the upload — server validates against policy.',
    enum: UPLOAD_PURPOSES,
    example: 'avatar',
  })
  @IsString()
  @IsIn(UPLOAD_PURPOSES, { message: 'purpose must be one of: avatar, quiz' })
  purpose!: UploadPurposeLiteral;

  @ApiProperty({
    description: 'Exact MIME type of the file to be uploaded (validated against purpose policy).',
    example: 'image/webp',
  })
  @IsString()
  @MinLength(1)
  contentType!: string;

  @ApiProperty({
    description: 'Exact size in bytes of the file to be uploaded (validated against purpose cap).',
    example: 184320,
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  contentLength!: number;

  @ApiProperty({
    description:
      'How long (seconds) the signed URL should remain valid. Clamped to [60, 3600] by the storage adapter. Defaults to 600.',
    example: 600,
    minimum: 60,
    maximum: 3600,
    required: false,
  })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(3600)
  expiresInSeconds?: number;
}

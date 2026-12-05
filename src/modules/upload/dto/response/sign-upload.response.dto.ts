import { ApiProperty } from '@nestjs/swagger';

export class SignUploadResponseDto {
  @ApiProperty({
    description: 'Presigned PUT URL the client should upload the file bytes to directly.',
    example: 'https://r2.example.com/quiz-app-assets/quiz-app/avatars/...?X-Amz-Signature=...',
  })
  uploadUrl!: string;

  @ApiProperty({
    description:
      'Opaque `public_id` allocated server-side. The client echoes this back when binding and patching the entity.',
    example:
      'quiz-app/avatars/019f5e13-1fca-798f-93cc-b5ef8699de25/019f5e4c-b6fa-72cd-a5a5-ffe59539701d',
  })
  publicId!: string;

  @ApiProperty({
    description: 'ISO 8601 timestamp at which the presigned URL will expire.',
    example: '2026-07-14T01:33:45.000Z',
  })
  expiresAt!: string;

  @ApiProperty({
    description: 'Storage folder the upload will land in.',
    example: 'quiz-app/avatars',
  })
  folder!: string;

  @ApiProperty({
    description: 'Required `Content-Type` header for the presigned PUT request.',
    example: 'image/webp',
  })
  contentType!: string;

  @ApiProperty({
    description: 'Required `Content-Length` header (bytes) for the presigned PUT request.',
    example: 184320,
  })
  contentLength!: number;
}

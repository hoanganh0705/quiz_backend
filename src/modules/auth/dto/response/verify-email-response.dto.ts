import { ApiProperty } from '@nestjs/swagger';

export class VerifyEmailResponseDto {
  @ApiProperty({
    description: 'Email verification acknowledgement message',
    example: 'Verification processed. If valid, your email is now verified.',
  })
  message!: string;
}

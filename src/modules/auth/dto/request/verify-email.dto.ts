import { ApiProperty } from '@nestjs/swagger';

import { IsEmail, IsString, Matches, MaxLength } from 'class-validator';

export class VerifyEmailDto {
  @ApiProperty({
    description: 'Email address that was used during registration',
    maxLength: 255,
    format: 'email',
    example: 'alice@example.com',
  })
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({
    description: '6-digit numeric one-time verification code sent to the email address',
    pattern: '^\\d{6}$',
    example: '042819',
  })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Verification code must be exactly 6 numeric digits' })
  otp!: string;
}

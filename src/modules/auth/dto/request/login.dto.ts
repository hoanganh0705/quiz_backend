import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

import { EMAIL_MAX_LENGTH, NEW_PASSWORD_MAX } from './new-password.dto';

export class LoginDto {
  @ApiProperty({
    description: 'Registered email address',
    example: 'alice@example.com',
    format: 'email',
    maxLength: EMAIL_MAX_LENGTH,
  })
  @IsEmail()
  @MaxLength(EMAIL_MAX_LENGTH)
  email!: string;

  // Login intentionally allows a 6-character minimum for legacy accounts while
  // matching NEW_PASSWORD_MAX (128) so users with valid 101–128 char passwords
  // registered under RegisterDto/ResetPasswordDto/ChangePasswordDto can sign in.
  @ApiProperty({
    description: 'Account password',
    minLength: 6,
    maxLength: NEW_PASSWORD_MAX,
    example: 'Str0ng!Pass',
    writeOnly: true,
  })
  @IsString()
  @MinLength(6)
  @MaxLength(NEW_PASSWORD_MAX)
  password!: string;

  @ApiPropertyOptional({
    description: 'Keep me signed in across browser sessions',
    example: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}

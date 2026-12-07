import { ApiProperty } from '@nestjs/swagger';

import { IsEmail, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';

import {
  EMAIL_MAX_LENGTH,
  NEW_PASSWORD_MAX,
  NEW_PASSWORD_MAX_MESSAGE,
  NEW_PASSWORD_MESSAGE,
  NEW_PASSWORD_MIN,
  NEW_PASSWORD_MIN_MESSAGE,
  NEW_PASSWORD_REGEX,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  USERNAME_REGEX,
  USERNAME_REGEX_MESSAGE,
  USERNAME_REGEX_PATTERN,
} from './new-password.dto';

export class RegisterDto {
  @ApiProperty({
    description:
      'Username (case-insensitive; stored lowercase). Accepts letters, numbers, periods, underscores, hyphens.',
    minLength: USERNAME_MIN_LENGTH,
    maxLength: USERNAME_MAX_LENGTH,
    pattern: USERNAME_REGEX_PATTERN,
    example: 'john_doe',
  })
  @IsString()
  @Length(USERNAME_MIN_LENGTH, USERNAME_MAX_LENGTH)
  @Matches(USERNAME_REGEX, {
    message: USERNAME_REGEX_MESSAGE,
  })
  username!: string;

  @ApiProperty({
    description: 'Valid email address',
    maxLength: EMAIL_MAX_LENGTH,
    format: 'email',
    example: 'alice@example.com',
  })
  @IsEmail()
  @MaxLength(EMAIL_MAX_LENGTH)
  email!: string;

  @ApiProperty({
    description:
      'Password: minimum 8 characters, must contain at least one uppercase letter, one lowercase letter, and one number',
    minLength: NEW_PASSWORD_MIN,
    maxLength: NEW_PASSWORD_MAX,
    example: 'NewSecurePassword123',
    writeOnly: true,
  })
  @IsString()
  @MinLength(NEW_PASSWORD_MIN, { message: NEW_PASSWORD_MIN_MESSAGE })
  @MaxLength(NEW_PASSWORD_MAX, { message: NEW_PASSWORD_MAX_MESSAGE })
  @Matches(NEW_PASSWORD_REGEX, { message: NEW_PASSWORD_MESSAGE })
  password!: string;
}

import { ApiProperty } from '@nestjs/swagger';

import { IsString, Length, Matches } from 'class-validator';

import {
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  USERNAME_REGEX,
  USERNAME_REGEX_MESSAGE,
  USERNAME_REGEX_PATTERN,
} from './new-password.dto';

export class CheckUsernameDto {
  @ApiProperty({
    description:
      'Username to check for availability (letters, numbers, periods, underscores, hyphens)',
    minLength: USERNAME_MIN_LENGTH,
    maxLength: USERNAME_MAX_LENGTH,
    pattern: USERNAME_REGEX_PATTERN,
    example: 'alice_wonder',
  })
  @IsString()
  @Length(USERNAME_MIN_LENGTH, USERNAME_MAX_LENGTH)
  @Matches(USERNAME_REGEX, {
    message: USERNAME_REGEX_MESSAGE,
  })
  username!: string;
}

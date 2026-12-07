import { ApiProperty } from '@nestjs/swagger';

import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

import { OAUTH_ID_TOKEN_MAX_LENGTH } from './new-password.dto';

export class GoogleLoginDto {
  @ApiProperty({
    description: 'The Google ID token obtained from the Google Sign-In flow.',
    maxLength: OAUTH_ID_TOKEN_MAX_LENGTH,
    example: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(OAUTH_ID_TOKEN_MAX_LENGTH)
  idToken!: string;
}

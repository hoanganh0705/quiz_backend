import { ApiProperty } from '@nestjs/swagger';

export class OAuthLinkedAccountDto {
  @ApiProperty({ description: 'OAuth link record identifier' })
  oauthAccountId!: string;

  @ApiProperty({ description: 'OAuth provider identifier', enum: ['google'], example: 'google' })
  provider!: 'google';

  @ApiProperty({ description: 'Provider-assigned user identifier' })
  providerUserId!: string;

  @ApiProperty({ description: 'Timestamp when the account was linked' })
  createdAt!: string;
}

export class OAuthAccountListResponseDto {
  @ApiProperty({ type: [OAuthLinkedAccountDto] })
  accounts!: OAuthLinkedAccountDto[];
}

export class UnlinkOAuthAccountResponseDto {
  @ApiProperty({ enum: ['google'], example: 'google' })
  provider!: 'google';

  @ApiProperty({ example: true })
  unlinked!: boolean;

  @ApiProperty({ example: 'Google account unlinked successfully' })
  message!: string;
}

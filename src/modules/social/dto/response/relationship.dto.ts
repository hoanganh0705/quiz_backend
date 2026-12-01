import { ApiProperty } from '@nestjs/swagger';

export class RelationshipStatusDto {
  @ApiProperty({ description: 'Whether the viewed user is a mutual friend', example: false })
  isFriend!: boolean;

  @ApiProperty({
    description: 'Whether there is a pending friend request between the two users',
    example: true,
  })
  hasPendingRequest!: boolean;

  @ApiProperty({
    description: 'Whether the current user has blocked the viewed user',
    example: false,
  })
  isBlocked!: boolean;

  @ApiProperty({
    description: 'Whether the current user is blocked by the viewed user',
    example: false,
  })
  isBlockedBy!: boolean;
}

export class SocialCountsDto {
  @ApiProperty({ description: 'Number of mutual friends', example: 12 })
  friendCount!: number;

  @ApiProperty({ description: 'Number of followers (deprecated, always 0)', example: 0 })
  followerCount!: number;

  @ApiProperty({
    description: 'Number of accounts the user is following (deprecated, always 0)',
    example: 0,
  })
  followingCount!: number;
}

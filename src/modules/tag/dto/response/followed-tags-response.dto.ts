import { ApiProperty } from '@nestjs/swagger';

import { CursorPagination } from '@/common/responses/pagination';

import { FollowedTagItemDto } from './followed-tag-item.dto';

export class FollowedTagsResponseDto {
  @ApiProperty({
    description: 'Tags the authenticated user follows, ordered by most recently followed',
    type: [FollowedTagItemDto],
  })
  items!: FollowedTagItemDto[];

  @ApiProperty({ description: 'Cursor pagination metadata', type: () => CursorPagination })
  pagination!: CursorPagination;
}

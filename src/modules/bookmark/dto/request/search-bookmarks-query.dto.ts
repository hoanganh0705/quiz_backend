import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

import {
  BOOKMARK_DEFAULT_PAGE_LIMIT,
  BOOKMARK_SEARCH_MAX_LENGTH,
  BOOKMARK_SEARCH_MIN_LENGTH,
} from '../../bookmark.constants';

export class SearchBookmarksQueryDto {
  @ApiProperty({
    description: 'Search term matched against quiz title and slug',
    example: 'react',
    minLength: BOOKMARK_SEARCH_MIN_LENGTH,
    maxLength: BOOKMARK_SEARCH_MAX_LENGTH,
  })
  @IsString()
  @MinLength(BOOKMARK_SEARCH_MIN_LENGTH)
  @MaxLength(BOOKMARK_SEARCH_MAX_LENGTH)
  q!: string;

  @ApiPropertyOptional({
    description: 'Opaque cursor for pagination (omit for the first page)',
    type: String,
    example: 'eyJib29rbWFya2VkQXQiOiIyMDI2LTAxLTAxVDAwOjAwOjAwWiIsImJvb2ttYXJrSWQiOiJ1dWlkIn0=',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Maximum number of items to return (1–100)',
    minimum: 1,
    maximum: 100,
    default: BOOKMARK_DEFAULT_PAGE_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = BOOKMARK_DEFAULT_PAGE_LIMIT;
}

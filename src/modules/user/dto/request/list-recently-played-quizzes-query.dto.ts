import { ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export const RECENTLY_PLAYED_DEFAULT_LIMIT = 8;

export class ListRecentlyPlayedQuizzesQueryDto {
  @ApiPropertyOptional({
    description: 'Opaque cursor for pagination',
    example: 'eyJwbGF5ZWRBdCI6IjIwMjYtMDEtMDFUMDA6MDA6MDBaIiwiYXR0ZW1wdElkIjoidXVpZCJ9',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Maximum number of items to return (1-100)',
    minimum: 1,
    maximum: 100,
    default: RECENTLY_PLAYED_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = RECENTLY_PLAYED_DEFAULT_LIMIT;
}

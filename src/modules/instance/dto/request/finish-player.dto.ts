import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsOptional, IsUUID } from 'class-validator';

export class FinishPlayerDto {
  @ApiPropertyOptional({
    description: 'Optional attempt UUID to link and finalize for the finishing player',
    type: String,
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsUUID('7')
  attemptId?: string | null;
}

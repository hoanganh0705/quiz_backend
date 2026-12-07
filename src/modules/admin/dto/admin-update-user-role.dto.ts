import { ApiProperty } from '@nestjs/swagger';

import { IsIn } from 'class-validator';

import { USER_ROLES } from '@/common/types/user-role.type';

import type { UserRole } from '@/common/types/user-role.type';

export class AdminUpdateUserRoleDto {
  @ApiProperty({ description: 'New system role', enum: USER_ROLES, example: 'moderator' })
  @IsIn(USER_ROLES)
  role!: UserRole;
}

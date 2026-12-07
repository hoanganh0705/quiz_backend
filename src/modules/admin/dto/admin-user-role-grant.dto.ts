import { ApiProperty } from '@nestjs/swagger';

import { IsIn, IsNotEmpty, IsString } from 'class-validator';

import { USER_ROLES } from '@/common/types/user-role.type';

import type { UserRole } from '@/common/types/user-role.type';

export class AdminUserRoleGrantDto {
  @ApiProperty({
    description: 'System role to grant',
    enum: USER_ROLES,
    example: 'moderator',
  })
  @IsString()
  @IsNotEmpty()
  @IsIn(USER_ROLES)
  role!: UserRole;
}

export class AdminUserRoleResponseDto {
  @ApiProperty({ description: 'Target user UUID', format: 'uuid' })
  readonly userId!: string;

  @ApiProperty({ description: 'Assigned role', enum: USER_ROLES })
  readonly role!: string;

  @ApiProperty({ description: 'Timestamp when role was assigned (ISO 8601)' })
  readonly grantedAt!: string;
}

export class AdminUserRoleItemDto {
  @ApiProperty({ description: 'Role name', enum: USER_ROLES })
  readonly role!: string;

  @ApiProperty({ description: 'Timestamp when role was assigned (ISO 8601)' })
  readonly grantedAt!: string;
}

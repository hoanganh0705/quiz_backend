import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

import { USER_ROLES } from '@/common/types/user-role.type';

import type { UserRole } from '@/common/types/user-role.type';

export class AdminCreateUserDto {
  @ApiProperty({
    description: 'Unique username',
    minLength: 3,
    maxLength: 50,
    example: 'new_admin_user',
  })
  @IsString()
  @MinLength(3)
  @MaxLength(50)
  username!: string;

  @ApiProperty({ description: 'User email address', example: 'user@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({
    description: 'Initial account password',
    minLength: 8,
    maxLength: 72,
    example: 'SecurePassword123!',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password!: string;

  @ApiPropertyOptional({ description: 'Public display name', maxLength: 100, example: 'Jane Doe' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  displayName?: string;

  @ApiPropertyOptional({
    description: 'System role assignment',
    enum: USER_ROLES,
    default: 'user',
  })
  @IsOptional()
  @IsIn(USER_ROLES)
  role?: UserRole = 'user';

  @ApiPropertyOptional({ description: 'Pre-verify email', default: true })
  @IsOptional()
  @IsBoolean()
  isVerified?: boolean = true;
}

import { Inject, Injectable, InternalServerErrorException } from '@nestjs/common';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { passwordHistory, users } from '@/core/database/schema';

import { isPostgresUniqueViolation } from '@/common/utils/db-error.util';

import { USER_IDENTITY_COLUMNS } from './user.types';

import type { DrizzleDB } from '@/core/database/database.module';
import type { CreatedUserRow } from './user.types';

@Injectable()
export class UserRegistrationRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async createUserWithPasswordHistory(params: {
    email: string;
    username: string;
    passwordHash: string;
    nowIso: string;
  }): Promise<CreatedUserRow | null> {
    try {
      return await this.db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(users)
          .values({
            email: params.email,
            username: params.username,
            passwordHash: params.passwordHash,
          })
          .returning({
            ...USER_IDENTITY_COLUMNS,
            createdAt: users.createdAt,
            isVerified: users.isVerified,
          });

        if (!inserted) {
          throw new InternalServerErrorException('Failed to create user');
        }

        await tx.insert(passwordHistory).values({
          userId: inserted.userId,
          passwordHash: params.passwordHash,
          createdAt: params.nowIso,
        });

        return inserted;
      });
    } catch (error: unknown) {
      if (isPostgresUniqueViolation(error)) {
        return null;
      }
      throw error;
    }
  }
}

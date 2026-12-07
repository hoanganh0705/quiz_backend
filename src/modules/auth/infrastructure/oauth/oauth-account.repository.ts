import { Inject, Injectable } from '@nestjs/common';

import { and, eq } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { oauthAccounts, users } from '@/core/database/schema';

import { ID_GENERATOR, type IdGeneratorPort } from '@/common/utils/id-generator';

import { OAUTH_NO_PASSWORD_HASH } from '../../domain/oauth/oauth.constants';
import { OUTBOX_PORT, type OutboxPort } from '../../domain/ports/outbox.port';

import type { DrizzleDB } from '@/core/database/database.module';
import type { UserRole } from '@/common/types/user-role.type';
import type { OAuthAccountRecord, OAuthProvider } from '../../domain/oauth/oauth.types';
import type { OAuthAccountRepositoryPort } from '../../domain/oauth/ports/oauth-account-repository.port';

@Injectable()
export class OAuthAccountRepository implements OAuthAccountRepositoryPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGeneratorPort,
  ) {}

  async findByProviderAndProviderUserId(
    provider: OAuthProvider,
    providerUserId: string,
  ): Promise<OAuthAccountRecord | null> {
    const [row] = await this.db
      .select({
        oauthAccountId: oauthAccounts.oauthAccountId,
        userId: oauthAccounts.userId,
        provider: oauthAccounts.provider,
        providerUserId: oauthAccounts.providerUserId,
        createdAt: oauthAccounts.createdAt,
      })
      .from(oauthAccounts)
      .where(
        and(eq(oauthAccounts.provider, provider), eq(oauthAccounts.providerUserId, providerUserId)),
      )
      .limit(1);

    if (!row || row.provider !== provider) {
      return null;
    }

    return row as OAuthAccountRecord;
  }

  async createOAuthUserWithLink(params: {
    userId?: string;
    provider: OAuthProvider;
    providerUserId: string;
    email: string;
    username: string;
  }): Promise<{
    userId: string;
    username: string;
    email: string;
    role: UserRole;
    oauthAccountId: string;
  }> {
    const preGeneratedUserId = params.userId ?? this.idGenerator.generate();
    const nowIso = new Date().toISOString();

    const result = await this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(users)
        .values({
          userId: preGeneratedUserId,
          email: params.email.toLowerCase(),
          username: params.username,
          passwordHash: OAUTH_NO_PASSWORD_HASH,
          isVerified: true,
        })
        .returning({ userId: users.userId, username: users.username });

      const [oauthAccount] = await tx
        .insert(oauthAccounts)
        .values({
          userId: preGeneratedUserId,
          provider: params.provider,
          providerUserId: params.providerUserId,
        })
        .returning({ oauthAccountId: oauthAccounts.oauthAccountId });

      await this.outbox.scheduleEvent(
        {
          aggregateType: 'oauth_account',
          eventType: 'oauth_account_created',
          payload: {
            userId: preGeneratedUserId,
            provider: params.provider,
            providerUserId: params.providerUserId,
            username: params.username,
          },
          nowIso,
        },
        tx,
      );

      return {
        userId: preGeneratedUserId,
        username: inserted.username,
        email: params.email.toLowerCase(),
        role: 'user' as const,
        oauthAccountId: oauthAccount.oauthAccountId,
      };
    });

    return result;
  }

  async linkOAuthAccountToExistingUser(params: {
    userId: string;
    provider: OAuthProvider;
    providerUserId: string;
  }): Promise<OAuthAccountRecord> {
    const nowIso = new Date().toISOString();

    const [result] = await this.db.transaction(async (tx) => {
      const record = await tx
        .insert(oauthAccounts)
        .values({
          userId: params.userId,
          provider: params.provider,
          providerUserId: params.providerUserId,
        })
        .returning({
          oauthAccountId: oauthAccounts.oauthAccountId,
          userId: oauthAccounts.userId,
          provider: oauthAccounts.provider,
          providerUserId: oauthAccounts.providerUserId,
          createdAt: oauthAccounts.createdAt,
        });

      await this.outbox.scheduleEvent(
        {
          aggregateType: 'oauth_account',
          eventType: 'oauth_account_linked',
          payload: {
            userId: params.userId,
            provider: params.provider,
            providerUserId: params.providerUserId,
          },
          nowIso,
        },
        tx,
      );

      return record;
    });

    // `provider` is `text` in the schema and `OAuthProvider` (literal
    // union) in the port. Narrow with a runtime check on the value
    // returned by Postgres so we do not need a structural cast.
    if (!result || (result.provider !== 'google' && result.provider !== params.provider)) {
      throw new Error('OAuth account link returned an unexpected provider');
    }

    return {
      oauthAccountId: result.oauthAccountId,
      userId: result.userId,
      provider: result.provider,
      providerUserId: result.providerUserId,
      createdAt: result.createdAt,
    };
  }

  async findByUserId(userId: string): Promise<OAuthAccountRecord[]> {
    const rows = await this.db
      .select({
        oauthAccountId: oauthAccounts.oauthAccountId,
        userId: oauthAccounts.userId,
        provider: oauthAccounts.provider,
        providerUserId: oauthAccounts.providerUserId,
        createdAt: oauthAccounts.createdAt,
      })
      .from(oauthAccounts)
      .where(eq(oauthAccounts.userId, userId));

    return rows.filter((row): row is OAuthAccountRecord => row.provider === 'google');
  }

  async deleteByUserIdAndProvider(params: {
    userId: string;
    provider: OAuthProvider;
  }): Promise<boolean> {
    const nowIso = new Date().toISOString();

    return this.db.transaction(async (tx) => {
      const deleted = await tx
        .delete(oauthAccounts)
        .where(
          and(eq(oauthAccounts.userId, params.userId), eq(oauthAccounts.provider, params.provider)),
        )
        .returning({ oauthAccountId: oauthAccounts.oauthAccountId });

      if (deleted.length === 0) {
        return false;
      }

      await this.outbox.scheduleEvent(
        {
          aggregateType: 'oauth_account',
          eventType: 'oauth_account_unlinked',
          payload: {
            userId: params.userId,
            provider: params.provider,
          },
          nowIso,
        },
        tx,
      );

      return true;
    });
  }
}

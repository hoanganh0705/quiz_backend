import { InternalServerErrorException } from '@nestjs/common';

import { passwordHistory, users } from '@/core/database/schema';

import { UserRegistrationRepository } from './aggregates/user-registration.repository';

import type { DrizzleDB } from '@/core/database/database.module';

describe('UserRegistrationRepository.createUserWithPasswordHistory', () => {
  const params = {
    email: 'alice@example.com',
    username: 'alice',
    passwordHash: 'hashed-password',
    nowIso: '2026-08-18T00:00:00.000Z',
  };

  const createdUserRow = {
    userId: 'user-1',
    username: 'alice',
    email: 'alice@example.com',
    role: 'user' as const,
    createdAt: params.nowIso,
    isVerified: false,
  };

  function makeMockDb(opts: {
    userReturning?: (typeof createdUserRow)[];
    historyError?: Error;
    userInsertError?: Error;
  }) {
    const historyValues = jest.fn().mockImplementation(() => {
      if (opts.historyError) {
        return Promise.reject(opts.historyError);
      }
      return Promise.resolve(undefined);
    });

    const userReturning = jest.fn().mockImplementation(() => {
      if (opts.userInsertError) {
        return Promise.reject(opts.userInsertError);
      }
      return Promise.resolve(opts.userReturning ?? [createdUserRow]);
    });

    const userValues = jest.fn().mockReturnValue({ returning: userReturning });

    const tx = {
      insert: jest.fn((table: unknown) => {
        if (table === users) {
          return { values: userValues };
        }
        if (table === passwordHistory) {
          return { values: historyValues };
        }
        throw new Error('Unexpected table insert');
      }),
    };

    const db = {
      transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };

    return {
      db: db as unknown as DrizzleDB,
      tx,
      userValues,
      historyValues,
      transactionMock: db.transaction,
    };
  }

  it('inserts the user and initial password history inside a single transaction', async () => {
    const { db, tx, userValues, historyValues, transactionMock } = makeMockDb({});
    const repo = new UserRegistrationRepository(db);

    const result = await repo.createUserWithPasswordHistory(params);

    expect(result).toEqual(createdUserRow);
    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(tx.insert).toHaveBeenNthCalledWith(1, users);
    expect(userValues).toHaveBeenCalledWith({
      email: params.email,
      username: params.username,
      passwordHash: params.passwordHash,
    });
    expect(tx.insert).toHaveBeenNthCalledWith(2, passwordHistory);
    expect(historyValues).toHaveBeenCalledWith({
      userId: createdUserRow.userId,
      passwordHash: params.passwordHash,
      createdAt: params.nowIso,
    });
  });

  it('returns null when PostgreSQL raises a unique constraint violation (23505)', async () => {
    const uniqueErr = Object.assign(new Error('duplicate key'), { code: '23505' });
    const { db } = makeMockDb({ userInsertError: uniqueErr });
    const repo = new UserRegistrationRepository(db);

    await expect(repo.createUserWithPasswordHistory(params)).resolves.toBeNull();
  });

  it('propagates non-unique-violation errors when password history insert fails', async () => {
    const dbErr = new Error('connection terminated');
    const { db } = makeMockDb({ historyError: dbErr });
    const repo = new UserRegistrationRepository(db);

    await expect(repo.createUserWithPasswordHistory(params)).rejects.toThrow(
      'connection terminated',
    );
  });

  it('throws InternalServerErrorException when the user insert returns no row', async () => {
    const { db } = makeMockDb({ userReturning: [] });
    const repo = new UserRegistrationRepository(db);

    await expect(repo.createUserWithPasswordHistory(params)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});

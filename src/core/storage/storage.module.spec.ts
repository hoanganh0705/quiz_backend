import { StorageModule } from './storage.module';
import { FakeStorageAdapter } from './infrastructure/fake/fake-storage.adapter';
import { R2StorageAdapter, R2StorageModule } from './infrastructure/r2/r2.module';
import { StorageAssetsRepository } from './infrastructure/repositories/storage-assets.repository';

describe('StorageModule.forRoot', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('forbids STORAGE_ADAPTER=fake when NODE_ENV=production', () => {
    process.env.NODE_ENV = 'production';
    process.env.STORAGE_ADAPTER = 'fake';

    expect(() => StorageModule.forRoot()).toThrow(/forbidden in production/i);
  });

  it('registers FakeStorageAdapter and StorageAssetsRepository when adapter=fake', () => {
    const mod = StorageModule.forRoot({ adapter: 'fake' });
    expect(mod.global).toBe(true);
    expect(mod.providers).toEqual(
      expect.arrayContaining([FakeStorageAdapter, StorageAssetsRepository]),
    );
  });

  it('imports R2StorageModule without duplicating R2StorageAdapter in providers', () => {
    const mod = StorageModule.forRoot({ adapter: 'r2' });
    expect(mod.global).toBe(true);
    expect(mod.imports).toEqual([R2StorageModule]);
    expect(mod.providers).not.toContain(R2StorageAdapter);
    expect(mod.providers).toContain(StorageAssetsRepository);
  });
});

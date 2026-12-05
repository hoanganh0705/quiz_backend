/**
 * `core/storage` barrel.
 *
 * Consumers should import from here, not from sub-paths:
 *
 *   import { STORAGE_PORT, StorageModule, type StoragePort } from '@/core/storage';
 *
 * The two adapters (`FakeStorageAdapter`, `R2StorageAdapter`) are
 * also exported so tests can reach `clear()` on the fake and so future
 * modules can take a direct dependency on a specific adapter if they
 * have to (none do today).
 */

export { STORAGE_PORT } from './storage.port';
export { UPLOAD_POLICY, MAX_UPLOAD_BYTES, ALL_ALLOWED_UPLOAD_MIMES } from './domain/upload-policy';
export type { UploadPolicy } from './domain/upload-policy';
export { UPLOAD_PURPOSES, StorageProviderError } from './storage.types';
export type {
  StoragePort,
  UploadInput,
  UploadResult,
  UploadPurpose,
  SignedUpload,
  HeadObjectResult,
} from './storage.types';

export {
  STORAGE_ASSETS_REPOSITORY,
  type StorageAssetsRepositoryPort,
} from './domain/ports/storage-assets-repository.port';

export { StorageModule } from './storage.module';
export type { StorageAdapterKind, StorageModuleOptions } from './storage.module';

export { StorageAssetsRepository } from './infrastructure/repositories/storage-assets.repository';
export { FakeStorageAdapter } from './infrastructure/fake/fake-storage.adapter';
export { R2StorageModule, R2StorageAdapter } from './infrastructure/r2/r2.module';

export {
  StorageApplicationService,
  StorageOwnershipBindFailedError,
} from './application/storage.application.service';
export {
  StorageImageLifecycleService,
  type ReadAvatarPublicIdFn,
  type ReadQuizCoverPublicIdFn,
} from './application/storage-image-lifecycle.service';

/* eslint-disable @typescript-eslint/prefer-promise-reject-errors, @typescript-eslint/only-throw-error */

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

import {
  StorageOwnershipBindFailedError,
  type HeadObjectResult,
  type SignedUpload,
  type StoragePort,
  type UploadInput,
  type UploadPurpose,
  type UploadResult,
} from '@/core/storage';

import { UPLOAD_POLICY } from '@/core/storage/domain/upload-policy';
import { UploadApplicationService } from './upload.application.service';
import type { StorageApplicationService } from '@/core/storage';

class FakeStoragePort implements StoragePort {
  readonly uploaded: UploadInput[] = [];
  readonly deleted: string[] = [];
  readonly storedObjects = new Map<string, { contentType?: string; contentLength?: number }>();
  /** If set, `upload` throws this. */
  uploadError: unknown = null;
  /** If set, `delete` throws this. */
  deleteError: unknown = null;

  upload(input: UploadInput): Promise<UploadResult> {
    if (this.uploadError) {
      return Promise.reject(this.uploadError);
    }
    this.uploaded.push(input);
    const policy = UPLOAD_POLICY[input.purpose];
    const publicId = `${policy.folder}/${input.ownerId}/fake-uuid`;
    return Promise.resolve({
      publicId,
      url: `https://fake.test/${publicId}`,
      bytes: input.bytes,
      format: 'webp',
      width: 1024,
      height: 1024,
    });
  }

  delete(publicId: string): Promise<void> {
    if (this.deleteError) {
      return Promise.reject(this.deleteError);
    }
    this.deleted.push(publicId);
    return Promise.resolve();
  }

  headObject(publicId: string): Promise<HeadObjectResult> {
    const obj = this.storedObjects.get(publicId);
    if (!obj) {
      return Promise.resolve({ exists: false });
    }
    return Promise.resolve({
      exists: true,
      contentType: obj.contentType,
      contentLength: obj.contentLength,
    });
  }

  deriveUrl(publicId: string, _purpose: 'avatar' | 'quiz'): string {
    return `https://fake.test/derived/${publicId}`;
  }

  ping(): Promise<void> {
    return Promise.resolve();
  }

  createSignedUpload(input: {
    ownerId: string;
    purpose: UploadPurpose;
    contentType: string;
    contentLength: number;
    expiresInSeconds: number;
  }): Promise<SignedUpload> {
    const policy = UPLOAD_POLICY[input.purpose];
    const publicId = `${policy.folder}/${input.ownerId}/signed-fake-uuid`;
    const expiresAt = new Date(Date.now() + input.expiresInSeconds * 1000).toISOString();
    return Promise.resolve({
      uploadUrl: `https://fake.test/${publicId}`,
      publicId,
      expiresAt,
      folder: policy.folder,
      contentType: input.contentType,
      contentLength: input.contentLength,
    });
  }

  clear(): void {
    /* no-op */
  }
}

class FakeOwnershipService {
  readonly binds: Array<{ publicId: string; ownerId: string; purpose: 'avatar' | 'quiz' }> = [];
  /**
   * Public ids considered to already exist in `storage_assets`. The
   * upload service's `bindAsset` uses this set to decide whether to
   * 404 (no row) vs. attempt a bind. Tests pre-populate it explicitly
   * so the existence check is independent of the bind history.
   */
  readonly existingPublicIds = new Set<string>();
  /** If set, `bindAssetToOwner` throws this. */
  bindError: unknown = null;

  async bindAssetToOwner(input: {
    publicId: string;
    ownerId: string;
    purpose: 'avatar' | 'quiz';
  }): Promise<void> {
    if (this.bindError) {
      throw this.bindError;
    }
    this.binds.push(input);
    this.existingPublicIds.add(input.publicId);
  }

  async assetExists(publicId: string): Promise<boolean> {
    return this.existingPublicIds.has(publicId);
  }

  // The remaining two operations are not exercised here; the upload
  // service only calls `bindAssetToOwner` and `assetExists`. We
  // provide stubs so the shape matches.
  async userOwnsAssetForPurpose(input: {
    publicId: string;
    ownerId: string;
    purpose: 'avatar' | 'quiz';
  }): Promise<boolean> {
    return this.binds.some(
      (b) =>
        b.publicId === input.publicId && b.ownerId === input.ownerId && b.purpose === input.purpose,
    );
  }
  async unbindAsset(): Promise<void> {
    /* no-op */
  }
}

function makeFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  const defaultBuffer = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]);
  return {
    fieldname: 'file',
    originalname: 'avatar.png',
    encoding: '7bit',
    mimetype: 'image/png',
    size: 1024,
    buffer: defaultBuffer,
    destination: '',
    filename: '',
    path: '',
    stream: undefined as never,
    ...overrides,
  };
}

function makeService() {
  const storage = new FakeStoragePort();
  const ownership = new FakeOwnershipService();
  // PinoLogger-shaped stub: only the methods the application service
  // actually calls are implemented. Real `PinoLogger` is not needed
  // in unit tests — the logger is exercised at the integration tier.
  const logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
    fatal: jest.fn(),
  };
  const service = new UploadApplicationService(
    storage,
    ownership as unknown as StorageApplicationService,
    logger as never,
  );
  return { service, storage, ownership, logger };
}

describe('UploadApplicationService', () => {
  describe('happy path', () => {
    it('uploads, binds, and returns the result', async () => {
      const { service, storage, ownership } = makeService();
      const file = makeFile();
      const result = await service.uploadAvatarOrQuizCover({
        ownerId: 'u1',
        purpose: 'avatar',
        file,
      });
      expect(result.publicId).toMatch(/^quiz-app\/avatars\/u1\//);
      expect(storage.uploaded).toHaveLength(1);
      expect(ownership.binds).toEqual([
        { publicId: result.publicId, ownerId: 'u1', purpose: 'avatar' },
      ]);
    });

    it('uses the quiz folder when purpose is quiz', async () => {
      const { service, storage, ownership } = makeService();
      const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
      const file = makeFile({ size: 2 * 1024 * 1024, mimetype: 'image/jpeg', buffer: jpegBytes });
      const result = await service.uploadAvatarOrQuizCover({
        ownerId: 'u1',
        purpose: 'quiz',
        file,
      });
      expect(result.publicId).toMatch(/^quiz-app\/quizzes\/u1\//);
      expect(storage.uploaded[0].purpose).toBe('quiz');
      expect(ownership.binds[0].purpose).toBe('quiz');
    });
  });

  describe('input validation', () => {
    it('throws UPLOAD_NO_FILE when file is missing', async () => {
      const { service } = makeService();
      await expect(
        service.uploadAvatarOrQuizCover({
          ownerId: 'u1',
          purpose: 'avatar',
          file: undefined,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a MIME outside the avatar allowlist', async () => {
      const { service } = makeService();
      const file = makeFile({ mimetype: 'application/pdf' });
      await expect(
        service.uploadAvatarOrQuizCover({ ownerId: 'u1', purpose: 'avatar', file }),
      ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
    });

    it('rejects an oversized avatar (5 MB + 1 byte)', async () => {
      const { service } = makeService();
      const file = makeFile({ size: 5 * 1024 * 1024 + 1 });
      await expect(
        service.uploadAvatarOrQuizCover({ ownerId: 'u1', purpose: 'avatar', file }),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);
    });

    it('allows an avatar exactly at the cap (5 MB)', async () => {
      const { service, storage } = makeService();
      const file = makeFile({ size: 5 * 1024 * 1024 });
      await service.uploadAvatarOrQuizCover({ ownerId: 'u1', purpose: 'avatar', file });
      expect(storage.uploaded).toHaveLength(1);
    });

    it('rejects an oversized quiz cover (8 MB + 1 byte)', async () => {
      const { service } = makeService();
      const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
      const file = makeFile({
        size: 8 * 1024 * 1024 + 1,
        mimetype: 'image/jpeg',
        buffer: jpegBytes,
      });
      await expect(
        service.uploadAvatarOrQuizCover({ ownerId: 'u1', purpose: 'quiz', file }),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);
    });

    it('rejects a buffer whose magic bytes do not match the declared MIME', async () => {
      const { service, storage } = makeService();
      const file = makeFile({
        mimetype: 'image/png',
        buffer: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]),
      });
      await expect(
        service.uploadAvatarOrQuizCover({ ownerId: 'u1', purpose: 'avatar', file }),
      ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
      expect(storage.uploaded).toHaveLength(0);
    });

    it('accepts a real JPEG whose magic bytes match the declared MIME', async () => {
      const { service, storage } = makeService();
      const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
      const file = makeFile({ mimetype: 'image/jpeg', buffer: jpegBytes });
      await service.uploadAvatarOrQuizCover({ ownerId: 'u1', purpose: 'avatar', file });
      expect(storage.uploaded).toHaveLength(1);
    });

    it('accepts a real WebP whose magic bytes match the declared MIME', async () => {
      const { service, storage } = makeService();
      const riff = Buffer.from('RIFF', 'ascii');
      const size = Buffer.from([0x1a, 0x00, 0x00, 0x00]);
      const webp = Buffer.from('WEBP', 'ascii');
      const webpBytes = Buffer.concat([riff, size, webp]);
      const file = makeFile({ mimetype: 'image/webp', buffer: webpBytes });
      await service.uploadAvatarOrQuizCover({ ownerId: 'u1', purpose: 'avatar', file });
      expect(storage.uploaded).toHaveLength(1);
    });
  });

  describe('storage adapter failure', () => {
    it('maps a non-retryable upload error to UPLOAD_PROVIDER_UNAVAILABLE', async () => {
      const { service, storage, ownership } = makeService();
      storage.uploadError = new Error('magic-byte mismatch');
      await expect(
        service.uploadAvatarOrQuizCover({
          ownerId: 'u1',
          purpose: 'avatar',
          file: makeFile(),
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      // No bind was attempted.
      expect(ownership.binds).toEqual([]);
    });
  });

  describe('ownership bind failure', () => {
    it('best-effort deletes the storage asset and throws InternalServerErrorException (UPLOAD_OWNERSHIP_BIND_FAILED)', async () => {
      const { service, storage, ownership } = makeService();
      ownership.bindError = new StorageOwnershipBindFailedError('collision');
      const file = makeFile();
      await expect(
        service.uploadAvatarOrQuizCover({
          ownerId: 'u1',
          purpose: 'avatar',
          file,
        }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      // The cleanup must run against the publicId the adapter returned.
      expect(storage.deleted).toHaveLength(1);
    });

    it('still throws when the cleanup itself fails (orphan remains, admin must sweep)', async () => {
      const { service, storage, ownership } = makeService();
      ownership.bindError = new StorageOwnershipBindFailedError('collision');
      storage.deleteError = new Error('Storage 503');
      await expect(
        service.uploadAvatarOrQuizCover({
          ownerId: 'u1',
          purpose: 'avatar',
          file: makeFile(),
        }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    });

    it('wraps a non-typed repository error in InternalServerErrorException (UPLOAD_OWNERSHIP_BIND_FAILED)', async () => {
      const { service, ownership } = makeService();
      ownership.bindError = new Error('raw drizzle UNIQUE violation');
      await expect(
        service.uploadAvatarOrQuizCover({
          ownerId: 'u1',
          purpose: 'avatar',
          file: makeFile(),
        }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });

  describe('signUpload', () => {
    it('returns a signed envelope with the expected fields', async () => {
      const { service } = makeService();
      const signed = await service.signUpload({
        ownerId: 'u1',
        purpose: 'avatar',
        contentType: 'image/webp',
        contentLength: 1024,
      });
      expect(signed.publicId).toMatch(/^quiz-app\/avatars\/u1\//);
      expect(signed.folder).toBe('quiz-app/avatars');
      expect(signed.uploadUrl).toMatch(/^https?:\/\//);
      expect(signed.contentType).toBe('image/webp');
      expect(signed.contentLength).toBe(1024);
      expect(signed.expiresAt).toMatch(/T/);
    });

    it('passes a custom expiresInSeconds through to the storage port', async () => {
      const storage = new FakeStoragePort();
      const ownership = new FakeOwnershipService();
      const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
      const service = new UploadApplicationService(
        storage,
        ownership as unknown as StorageApplicationService,
        logger as never,
      );
      const signed = await service.signUpload({
        ownerId: 'u1',
        purpose: 'quiz',
        contentType: 'image/png',
        contentLength: 2048,
        expiresInSeconds: 300,
      });
      expect(signed.folder).toBe('quiz-app/quizzes');
      const expectedExpiryMs = Date.now() + 300 * 1000;
      expect(Math.abs(new Date(signed.expiresAt).getTime() - expectedExpiryMs)).toBeLessThanOrEqual(
        5_000,
      );
    });

    it('rejects disallowed MIME type and oversized contentLength', async () => {
      const { service } = makeService();
      await expect(
        service.signUpload({
          ownerId: 'u1',
          purpose: 'avatar',
          contentType: 'image/svg+xml',
          contentLength: 1024,
        }),
      ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);

      await expect(
        service.signUpload({
          ownerId: 'u1',
          purpose: 'avatar',
          contentType: 'image/png',
          contentLength: 9 * 1024 * 1024,
        }),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);
    });
  });

  describe('bindAsset', () => {
    const ownerUuid = '0190f6a5-d2c4-7b3e-a8e9-2b9f7e2b8b1a';
    const otherUuid = '0190f6a5-d2c4-7b3e-a8e9-2b9f7e2b8b1c';
    const assetUuid = '0190f6a5-d2c4-7b3e-a8e9-2b9f7e2b8b1b';
    const avatarPublicId = `quiz-app/avatars/${ownerUuid}/${assetUuid}`;
    const quizPublicId = `quiz-app/quizzes/${ownerUuid}/${assetUuid}`;

    it('binds the (publicId, ownerId, purpose) row when the object exists in storage', async () => {
      const { service, storage, ownership } = makeService();
      storage.storedObjects.set(avatarPublicId, {
        contentType: 'image/png',
        contentLength: 1024,
      });
      await service.bindAsset({
        ownerId: ownerUuid,
        publicId: avatarPublicId,
        purpose: 'avatar',
      });
      expect(ownership.binds).toEqual([
        {
          publicId: avatarPublicId,
          ownerId: ownerUuid,
          purpose: 'avatar',
        },
      ]);
    });

    it('rejects binding another user publicId with ForbiddenException', async () => {
      const { service } = makeService();
      await expect(
        service.bindAsset({
          ownerId: ownerUuid,
          publicId: `quiz-app/avatars/${otherUuid}/${assetUuid}`,
          purpose: 'avatar',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('throws NotFoundException (UPLOAD_ASSET_NOT_FOUND) when object does not exist in storage', async () => {
      const { service, ownership } = makeService();
      const err = await service
        .bindAsset({
          ownerId: ownerUuid,
          publicId: avatarPublicId,
          purpose: 'avatar',
        })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect((err as NotFoundException).getResponse()).toMatchObject({
        code: 'UPLOAD_ASSET_NOT_FOUND',
      });
      expect(ownership.binds).toEqual([]);
    });

    it('maps ownership-bind failures (e.g. UNIQUE collision) to ConflictException', async () => {
      const { service, storage, ownership } = makeService();
      storage.storedObjects.set(avatarPublicId, {
        contentType: 'image/png',
        contentLength: 1024,
      });
      ownership.bindError = new StorageOwnershipBindFailedError('collision');
      await expect(
        service.bindAsset({
          ownerId: ownerUuid,
          publicId: avatarPublicId,
          purpose: 'avatar',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('maps the wire purpose literal through to the storage enum', async () => {
      const { service, storage, ownership } = makeService();
      storage.storedObjects.set(quizPublicId, {
        contentType: 'image/webp',
        contentLength: 2048,
      });
      await service.bindAsset({
        ownerId: ownerUuid,
        publicId: quizPublicId,
        purpose: 'quiz',
      });
      expect(ownership.binds[0].purpose).toBe('quiz');
    });
  });
});

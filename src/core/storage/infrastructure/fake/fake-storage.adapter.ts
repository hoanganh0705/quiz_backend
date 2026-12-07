import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';

import {
  type HeadObjectResult,
  type SignedUpload,
  type StoragePort,
  type UploadInput,
  type UploadPurpose,
  type UploadResult,
} from '../../storage.types';
import { UPLOAD_POLICY } from '../../domain/upload-policy';

interface StoredAsset {
  readonly buffer: Buffer;
  readonly mime: string;
  readonly bytes: number;
  readonly ownerId: string;
  readonly purpose: UploadPurpose;
  readonly createdAt: Date;
}

@Injectable()
export class FakeStorageAdapter implements StoragePort {
  private readonly assets = new Map<string, StoredAsset>();

  upload(input: UploadInput): Promise<UploadResult> {
    const policy = UPLOAD_POLICY[input.purpose];
    const publicId = `${policy.folder}/${input.ownerId}/${uuidv7()}`;
    const stored: StoredAsset = {
      buffer: input.buffer,
      mime: input.mime,
      bytes: input.bytes,
      ownerId: input.ownerId,
      purpose: input.purpose,
      createdAt: new Date(),
    };
    this.assets.set(publicId, stored);

    const format = input.mime.split('/')[1] ?? 'webp';
    const result: UploadResult = {
      publicId,
      url: this.deriveUrl(publicId, input.purpose),
      bytes: stored.bytes,
      format,
    };
    return Promise.resolve(result);
  }

  delete(publicId: string): Promise<void> {
    this.assets.delete(publicId);
    return Promise.resolve();
  }

  headObject(publicId: string): Promise<HeadObjectResult> {
    const asset = this.assets.get(publicId);
    if (!asset) {
      return Promise.resolve({ exists: false });
    }
    return Promise.resolve({
      exists: true,
      contentType: asset.mime,
      contentLength: asset.bytes,
    });
  }

  getObjectHeaderBytes(publicId: string, maxBytes = 16): Promise<Buffer | null> {
    const asset = this.assets.get(publicId);
    if (!asset) {
      return Promise.resolve(null);
    }
    return Promise.resolve(asset.buffer.subarray(0, maxBytes));
  }

  deriveUrl(publicId: string, _purpose: UploadPurpose): string {
    if (publicId.startsWith('http://') || publicId.startsWith('https://')) {
      return publicId;
    }
    const normalized = publicId.replace(/^\/+/, '');
    return `https://storage.fake.local/${normalized}`;
  }

  clear(): void {
    this.assets.clear();
  }

  async ping(): Promise<void> {
    return Promise.resolve();
  }

  createSignedUpload(input: {
    readonly ownerId: string;
    readonly purpose: UploadPurpose;
    readonly contentType: string;
    readonly contentLength: number;
    readonly expiresInSeconds: number;
  }): Promise<SignedUpload> {
    const policy = UPLOAD_POLICY[input.purpose];
    const publicId = `${policy.folder}/${input.ownerId}/${uuidv7()}`;
    const expiresInSeconds = Math.min(Math.max(input.expiresInSeconds, 60), 3600);
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();

    return Promise.resolve({
      uploadUrl: `https://storage.fake.local/upload/${publicId}`,
      publicId,
      expiresAt,
      folder: policy.folder,
      contentType: input.contentType,
      contentLength: input.contentLength,
    });
  }
}

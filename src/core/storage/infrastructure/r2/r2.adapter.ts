import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { v7 as uuidv7 } from 'uuid';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { r2Config, type R2Config } from '@/core/config';
import {
  StorageProviderError,
  type HeadObjectResult,
  type SignedUpload,
  type StoragePort,
  type UploadInput,
  type UploadPurpose,
  type UploadResult,
} from '../../storage.types';
import { UPLOAD_POLICY } from '../../domain/upload-policy';
import { R2_S3_CLIENT } from './r2.client';

const isNotFoundS3Error = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.Code === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  );
};

@Injectable()
export class R2StorageAdapter implements StoragePort {
  private readonly bucketName: string;
  private readonly publicUrl: string;
  private readonly accountId: string;

  constructor(
    @Inject(R2_S3_CLIENT) private readonly s3Client: S3Client,
    @Inject(r2Config.KEY) private readonly config: R2Config,
    @InjectPinoLogger(R2StorageAdapter.name) private readonly logger: PinoLogger,
  ) {
    this.bucketName = this.config.bucketName;
    this.publicUrl = this.config.publicUrl.replace(/\/+$/, '');
    this.accountId = this.config.accountId;
  }

  async upload(input: UploadInput): Promise<UploadResult> {
    const policy = UPLOAD_POLICY[input.purpose];
    const publicId = `${policy.folder}/${input.ownerId}/${uuidv7()}`;

    try {
      const command = new PutObjectCommand({
        Bucket: this.bucketName,
        Key: publicId,
        Body: input.buffer,
        ContentType: input.mime,
        ContentLength: input.bytes,
        CacheControl: 'public, max-age=31536000, immutable',
      });

      await this.s3Client.send(command);

      const format = input.mime.split('/')[1] ?? 'jpeg';

      return {
        publicId,
        url: this.deriveUrl(publicId, input.purpose),
        bytes: input.bytes,
        format,
      };
    } catch (err) {
      this.logger.warn({
        event: 'r2_upload_failed',
        publicId,
        purpose: input.purpose,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new StorageProviderError(
        'UPLOAD_PROVIDER_UNAVAILABLE',
        'Image upload to the storage provider failed. Please retry.',
        { cause: err },
      );
    }
  }

  async delete(publicId: string): Promise<void> {
    try {
      const command = new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: publicId,
      });
      await this.s3Client.send(command);
    } catch (err) {
      if (isNotFoundS3Error(err)) {
        return;
      }
      this.logger.warn({
        event: 'r2_destroy_failed',
        publicId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new StorageProviderError(
        'STORAGE_DELETE_FAILED',
        `Failed to delete object "${publicId}" from R2.`,
        { cause: err },
      );
    }
  }

  async headObject(publicId: string): Promise<HeadObjectResult> {
    try {
      const response = await this.s3Client.send(
        new HeadObjectCommand({
          Bucket: this.bucketName,
          Key: publicId,
        }),
      );
      return {
        exists: true,
        contentType: response.ContentType,
        contentLength: response.ContentLength,
      };
    } catch (err) {
      if (isNotFoundS3Error(err)) {
        return { exists: false };
      }
      this.logger.warn({
        event: 'r2_head_object_failed',
        publicId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new StorageProviderError(
        'UPLOAD_PROVIDER_UNAVAILABLE',
        'Failed to inspect uploaded object in storage.',
        { cause: err },
      );
    }
  }

  async getObjectHeaderBytes(publicId: string, maxBytes = 16): Promise<Buffer | null> {
    const endByte = Math.max(0, maxBytes - 1);
    try {
      const response = await this.s3Client.send(
        new GetObjectCommand({
          Bucket: this.bucketName,
          Key: publicId,
          Range: `bytes=0-${endByte}`,
        }),
      );
      if (!response.Body) {
        return null;
      }
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (err) {
      if (isNotFoundS3Error(err)) {
        return null;
      }
      this.logger.warn({
        event: 'r2_get_object_header_failed',
        publicId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new StorageProviderError(
        'UPLOAD_PROVIDER_UNAVAILABLE',
        'Failed to inspect uploaded object bytes in storage.',
        { cause: err },
      );
    }
  }

  deriveUrl(publicId: string, _purpose: UploadPurpose): string {
    if (publicId.startsWith('http://') || publicId.startsWith('https://')) {
      return publicId;
    }
    const normalizedKey = publicId.replace(/^\/+/, '');
    if (this.publicUrl) {
      return `${this.publicUrl}/${normalizedKey}`;
    }
    if (!this.accountId) {
      throw new StorageProviderError(
        'STORAGE_URL_MISCONFIGURED',
        'R2_PUBLIC_URL or R2_ACCOUNT_ID must be configured to derive storage URLs.',
      );
    }
    return `https://${this.accountId}.r2.cloudflarestorage.com/${this.bucketName}/${normalizedKey}`;
  }

  async ping(): Promise<void> {
    try {
      await this.s3Client.send(
        new HeadBucketCommand({
          Bucket: this.bucketName,
        }),
      );
    } catch (error) {
      this.logger.warn({
        event: 'r2_storage_ping_failed',
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  async createSignedUpload(input: {
    readonly ownerId: string;
    readonly purpose: UploadPurpose;
    readonly contentType: string;
    readonly contentLength: number;
    readonly expiresInSeconds: number;
  }): Promise<SignedUpload> {
    const policy = UPLOAD_POLICY[input.purpose];
    const publicId = `${policy.folder}/${input.ownerId}/${uuidv7()}`;
    const expiresInSeconds = Math.min(Math.max(input.expiresInSeconds, 60), 3600);
    const expiresAtMs = Date.now() + expiresInSeconds * 1000;

    try {
      const command = new PutObjectCommand({
        Bucket: this.bucketName,
        Key: publicId,
        ContentType: input.contentType,
        ContentLength: input.contentLength,
        CacheControl: 'public, max-age=31536000, immutable',
      });
      const uploadUrl = await getSignedUrl(this.s3Client, command, {
        expiresIn: expiresInSeconds,
      });
      const expiresAt = new Date(expiresAtMs).toISOString();

      this.logger.info({
        event: 'r2_signed_upload_issued',
        publicId,
        purpose: input.purpose,
        contentType: input.contentType,
        contentLength: input.contentLength,
        expiresAt,
      });

      return {
        uploadUrl,
        publicId,
        expiresAt,
        folder: policy.folder,
        contentType: input.contentType,
        contentLength: input.contentLength,
      };
    } catch (error) {
      this.logger.warn({
        event: 'r2_signed_upload_sign_failed',
        purpose: input.purpose,
        message: error instanceof Error ? error.message : String(error),
      });
      throw new StorageProviderError(
        'UPLOAD_SIGN_FAILED',
        'Failed to issue a signed upload URL. Please retry.',
        { cause: error },
      );
    }
  }
}

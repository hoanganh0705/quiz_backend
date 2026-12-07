import { promises as fs } from 'node:fs';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import {
  STORAGE_PORT,
  StorageApplicationService,
  StorageOwnershipBindFailedError,
  StorageProviderError,
  UPLOAD_POLICY,
} from '@/core/storage';

import { detectImageMimeFromBuffer } from '@/common/utils/mime-sniffer.util';
import { STORAGE_PUBLIC_ID_PATTERN } from '@/common/utils/storage-public-id.util';

import type { SignedUpload, StoragePort, UploadPurpose, UploadResult } from '@/core/storage';
import type { UploadPurposeLiteral } from '../dto/request/upload-file.request.dto';

@Injectable()
export class UploadApplicationService {
  constructor(
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly ownership: StorageApplicationService,
    @InjectPinoLogger(UploadApplicationService.name)
    private readonly logger: PinoLogger,
  ) {}

  async uploadAvatarOrQuizCover(input: {
    ownerId: string;
    purpose: UploadPurposeLiteral;
    file: Express.Multer.File | undefined;
  }): Promise<UploadResult> {
    if (!input.file) {
      throw new BadRequestException({
        code: 'UPLOAD_NO_FILE',
        message: 'Multipart field "file" is required.',
      });
    }

    const purpose: UploadPurpose = input.purpose;
    const policy = UPLOAD_POLICY[purpose];

    if (!policy.allowedMime.has(input.file.mimetype)) {
      throw new UnsupportedMediaTypeException({
        code: 'UPLOAD_UNSUPPORTED_MEDIA_TYPE',
        message: `Declared MIME "${input.file.mimetype}" is not allowed for purpose "${purpose}".`,
        allowed: Array.from(policy.allowedMime),
      });
    }

    if (input.file.size > policy.maxBytes) {
      throw new PayloadTooLargeException({
        code: 'UPLOAD_FILE_TOO_LARGE',
        message: `File exceeds ${policy.maxBytes} bytes for purpose "${purpose}".`,
        maxBytes: policy.maxBytes,
        actualBytes: input.file.size,
      });
    }

    const rawBuffer = input.file.buffer
      ? input.file.buffer
      : await this.readTempFile(input.file.path);
    const fileBytes = Buffer.isBuffer(rawBuffer)
      ? rawBuffer
      : Buffer.from(
          Array.isArray((rawBuffer as { data?: number[] })?.data)
            ? (rawBuffer as { data: number[] }).data
            : (rawBuffer as unknown as Uint8Array),
        );

    if (fileBytes.length > policy.maxBytes) {
      throw new PayloadTooLargeException({
        code: 'UPLOAD_FILE_TOO_LARGE',
        message: `File exceeds ${policy.maxBytes} bytes for purpose "${purpose}".`,
        maxBytes: policy.maxBytes,
        actualBytes: fileBytes.length,
      });
    }

    const sniffedMime = detectImageMimeFromBuffer(fileBytes);
    if (sniffedMime === null || sniffedMime !== input.file.mimetype) {
      throw new UnsupportedMediaTypeException({
        code: 'UPLOAD_UNSUPPORTED_FILE_TYPE',
        message:
          sniffedMime === null
            ? `Uploaded bytes do not match any supported image format for purpose "${purpose}".`
            : `Uploaded bytes declare MIME "${sniffedMime}" but the request declared "${input.file.mimetype}".`,
        allowed: Array.from(policy.allowedMime),
      });
    }

    let uploadResult: UploadResult;
    try {
      uploadResult = await this.storage.upload({
        buffer: fileBytes,
        mime: input.file.mimetype,
        bytes: fileBytes.length,
        purpose,
        ownerId: input.ownerId,
      });
    } catch (err) {
      this.logger.warn(
        {
          err,
          purpose,
          ownerId: input.ownerId,
          mime: input.file.mimetype,
        },
        'Storage upload failed; mapping to UPLOAD_PROVIDER_UNAVAILABLE',
      );
      throw new ServiceUnavailableException({
        code: 'UPLOAD_PROVIDER_UNAVAILABLE',
        message: 'Storage provider rejected the upload. Please retry shortly.',
      });
    }

    try {
      await this.ownership.bindAssetToOwner({
        publicId: uploadResult.publicId,
        ownerId: input.ownerId,
        purpose,
      });
    } catch (err) {
      this.logger.error(
        {
          err,
          publicId: uploadResult.publicId,
          ownerId: input.ownerId,
          purpose,
        },
        'Ownership bind failed after upload; best-effort deleting storage asset',
      );
      try {
        await this.storage.delete(uploadResult.publicId);
      } catch (cleanupErr) {
        this.logger.error(
          {
            err: cleanupErr,
            publicId: uploadResult.publicId,
          },
          'Best-effort cleanup of storage asset also failed; an orphan remains',
        );
      }
      throw new InternalServerErrorException({
        code: 'UPLOAD_OWNERSHIP_BIND_FAILED',
        message: 'Failed to bind uploaded asset to owner.',
      });
    }

    return uploadResult;
  }

  private async readTempFile(path: string | undefined): Promise<Buffer> {
    if (!path) {
      throw new BadRequestException({
        code: 'UPLOAD_NO_FILE',
        message: 'Multipart field "file" is required.',
      });
    }
    return fs.readFile(path);
  }

  async signUpload(input: {
    ownerId: string;
    purpose: UploadPurposeLiteral;
    contentType: string;
    contentLength: number;
    expiresInSeconds?: number;
  }): Promise<SignedUpload> {
    const purpose: UploadPurpose = input.purpose;
    const policy = UPLOAD_POLICY[purpose];

    if (!policy.allowedMime.has(input.contentType)) {
      throw new UnsupportedMediaTypeException({
        code: 'UPLOAD_UNSUPPORTED_MEDIA_TYPE',
        message: `Declared MIME "${input.contentType}" is not allowed for purpose "${purpose}".`,
        allowed: Array.from(policy.allowedMime),
      });
    }

    if (!Number.isInteger(input.contentLength) || input.contentLength <= 0) {
      throw new BadRequestException({
        code: 'UPLOAD_INVALID_CONTENT_LENGTH',
        message: 'contentLength must be a positive integer.',
      });
    }

    if (input.contentLength > policy.maxBytes) {
      throw new PayloadTooLargeException({
        code: 'UPLOAD_FILE_TOO_LARGE',
        message: `File exceeds ${policy.maxBytes} bytes for purpose "${purpose}".`,
        maxBytes: policy.maxBytes,
        actualBytes: input.contentLength,
      });
    }

    try {
      return await this.storage.createSignedUpload({
        ownerId: input.ownerId,
        purpose,
        contentType: input.contentType,
        contentLength: input.contentLength,
        expiresInSeconds: input.expiresInSeconds ?? 600,
      });
    } catch (err) {
      if (err instanceof StorageProviderError) {
        throw new InternalServerErrorException({
          code: err.code,
          message: err.message,
        });
      }
      throw err;
    }
  }

  async bindAsset(input: {
    ownerId: string;
    publicId: string;
    purpose: UploadPurposeLiteral;
  }): Promise<void> {
    const purpose: UploadPurpose = input.purpose;
    const policy = UPLOAD_POLICY[purpose];
    const expectedPrefix = `${policy.folder}/${input.ownerId}/`;

    if (
      !STORAGE_PUBLIC_ID_PATTERN.test(input.publicId) ||
      !input.publicId.startsWith(expectedPrefix)
    ) {
      throw new ForbiddenException({
        code: 'UPLOAD_ASSET_FORBIDDEN',
        message: `publicId "${input.publicId}" does not belong to the authenticated user for purpose "${purpose}".`,
      });
    }

    // Idempotent: if this user already bound this exact asset for this purpose, succeed.
    const alreadyOwned = await this.ownership.userOwnsAssetForPurpose({
      publicId: input.publicId,
      ownerId: input.ownerId,
      purpose,
    });
    if (alreadyOwned) {
      return;
    }

    const head = await this.storage.headObject(input.publicId);
    if (!head.exists) {
      throw new NotFoundException({
        code: 'UPLOAD_ASSET_NOT_FOUND',
        message: `No uploaded asset matches publicId "${input.publicId}". Complete the upload first or supply a publicId returned by the storage provider.`,
      });
    }

    if (head.contentLength !== undefined && head.contentLength > policy.maxBytes) {
      throw new PayloadTooLargeException({
        code: 'UPLOAD_FILE_TOO_LARGE',
        message: `Uploaded object exceeds ${policy.maxBytes} bytes for purpose "${purpose}".`,
        maxBytes: policy.maxBytes,
        actualBytes: head.contentLength,
      });
    }

    if (head.contentType !== undefined && !policy.allowedMime.has(head.contentType)) {
      throw new UnsupportedMediaTypeException({
        code: 'UPLOAD_UNSUPPORTED_MEDIA_TYPE',
        message: `Uploaded object MIME "${head.contentType}" is not allowed for purpose "${purpose}".`,
        allowed: Array.from(policy.allowedMime),
      });
    }

    if (typeof this.storage.getObjectHeaderBytes === 'function') {
      const headerBytes = await this.storage.getObjectHeaderBytes(input.publicId, 16);
      const sniffedMime = headerBytes ? detectImageMimeFromBuffer(headerBytes) : null;
      if (
        sniffedMime === null ||
        !policy.allowedMime.has(sniffedMime) ||
        (head.contentType !== undefined && sniffedMime !== head.contentType)
      ) {
        try {
          await this.storage.delete(input.publicId);
        } catch (cleanupErr) {
          this.logger.warn(
            { err: cleanupErr, publicId: input.publicId },
            'Best-effort cleanup of rejected presigned upload failed',
          );
        }
        throw new UnsupportedMediaTypeException({
          code: 'UPLOAD_UNSUPPORTED_FILE_TYPE',
          message:
            sniffedMime === null
              ? `Uploaded object bytes do not match any supported image format for purpose "${purpose}".`
              : `Uploaded object bytes declare MIME "${sniffedMime}" which does not match "${head.contentType ?? 'allowed policy'}".`,
          allowed: Array.from(policy.allowedMime),
        });
      }
    }

    try {
      await this.ownership.bindAssetToOwner({
        publicId: input.publicId,
        ownerId: input.ownerId,
        purpose,
      });
    } catch (err) {
      if (err instanceof StorageOwnershipBindFailedError) {
        throw new ConflictException({
          code: 'UPLOAD_OWNERSHIP_BIND_FAILED',
          message: 'Failed to bind uploaded asset to owner.',
        });
      }
      throw err;
    }
  }
}

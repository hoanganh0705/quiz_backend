import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

import { UploadFileRequestDto } from './upload-file.request.dto';
import { SignUploadRequestDto } from './sign-upload.request.dto';
import { BindUploadRequestDto } from './bind-upload.request.dto';

describe('Upload request DTOs', () => {
  describe('UploadFileRequestDto', () => {
    it('accepts a valid avatar purpose', async () => {
      const dto = plainToInstance(UploadFileRequestDto, { purpose: 'avatar' });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('accepts a valid quiz purpose', async () => {
      const dto = plainToInstance(UploadFileRequestDto, { purpose: 'quiz' });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rejects an unknown purpose', async () => {
      const dto = plainToInstance(UploadFileRequestDto, { purpose: 'unknown' });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      const constraintMessages = errors.flatMap((e) => Object.values(e.constraints ?? {}));
      expect(constraintMessages).toContain('purpose must be one of: avatar, quiz');
    });

    it('rejects a missing purpose', async () => {
      const dto = plainToInstance(UploadFileRequestDto, {});
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });

    it('rejects a non-string purpose', async () => {
      const dto = plainToInstance(UploadFileRequestDto, { purpose: 123 });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });
  });

  describe('SignUploadRequestDto', () => {
    it('accepts a valid purpose, contentType, and contentLength without expiresInSeconds', async () => {
      const dto = plainToInstance(SignUploadRequestDto, {
        purpose: 'avatar',
        contentType: 'image/webp',
        contentLength: 1024,
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('accepts a valid purpose with expiresInSeconds within range', async () => {
      const dto = plainToInstance(SignUploadRequestDto, {
        purpose: 'avatar',
        contentType: 'image/png',
        contentLength: 2048,
        expiresInSeconds: 300,
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rejects expiresInSeconds below the floor', async () => {
      const dto = plainToInstance(SignUploadRequestDto, {
        purpose: 'avatar',
        contentType: 'image/png',
        contentLength: 1024,
        expiresInSeconds: 10,
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });

    it('rejects expiresInSeconds above the ceiling', async () => {
      const dto = plainToInstance(SignUploadRequestDto, {
        purpose: 'avatar',
        contentType: 'image/png',
        contentLength: 1024,
        expiresInSeconds: 7200,
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });

    it('rejects a non-integer expiresInSeconds', async () => {
      const dto = plainToInstance(SignUploadRequestDto, {
        purpose: 'avatar',
        contentType: 'image/png',
        contentLength: 1024,
        expiresInSeconds: 100.5,
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });

    it('rejects an unknown purpose', async () => {
      const dto = plainToInstance(SignUploadRequestDto, {
        purpose: 'unknown',
        contentType: 'image/png',
        contentLength: 1024,
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });
  });

  describe('BindUploadRequestDto', () => {
    const validPublicId =
      'quiz-app/avatars/0190f6a5-d2c4-7b3e-a8e9-2b9f7e2b8b1a/0190f6a5-d2c4-7b3e-a8e9-2b9f7e2b8b1b';

    it('accepts a valid publicId and purpose', async () => {
      const dto = plainToInstance(BindUploadRequestDto, {
        publicId: validPublicId,
        purpose: 'avatar',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('rejects a malformed publicId', async () => {
      const dto = plainToInstance(BindUploadRequestDto, {
        publicId: 'quiz-app/avatars/u1/abc',
        purpose: 'avatar',
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });

    it('rejects an unknown purpose', async () => {
      const dto = plainToInstance(BindUploadRequestDto, {
        publicId: validPublicId,
        purpose: 'unknown',
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });

    it('rejects a missing purpose or publicId', async () => {
      const dto = plainToInstance(BindUploadRequestDto, {});
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });
  });
});

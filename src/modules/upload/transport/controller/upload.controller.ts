import * as os from 'node:os';
import * as path from 'node:path';

import {
  Body,
  Controller,
  FileTypeValidator,
  HttpCode,
  HttpStatus,
  MaxFileSizeValidator,
  Optional,
  ParseFilePipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { diskStorage } from 'multer';

import { ALL_ALLOWED_UPLOAD_MIMES, MAX_UPLOAD_BYTES } from '@/core/storage';

import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { CleanupTempFileInterceptor } from '@/common/interceptors/cleanup-temp-file.interceptor';
import { ApiCreatedResource, ApiOkResource } from '@/common/swagger/api-ok';

import { BindUploadRequestDto } from '../../dto/request/bind-upload.request.dto';
import { SignUploadRequestDto } from '../../dto/request/sign-upload.request.dto';
import { UploadFileRequestDto } from '../../dto/request/upload-file.request.dto';
import { BindUploadResponseDto } from '../../dto/response/bind-upload.response.dto';
import { SignUploadResponseDto } from '../../dto/response/sign-upload.response.dto';
import { UploadFileResponseDto } from '../../dto/response/upload-file.response.dto';
import { UploadPresenter } from '../presenter/upload.presenter';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import { UploadApplicationService } from '../../application/upload.application.service';

const ALLOWED_IMAGE_MIME_REGEX = new RegExp(
  `^(${Array.from(ALL_ALLOWED_UPLOAD_MIMES)
    .map((m) => m.replace('/', '\\/'))
    .join('|')})$`,
);

const fileInterceptorOptions = {
  storage: diskStorage({
    destination: os.tmpdir(),
    filename: (_req, file, cb) => {
      const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const ext = path.extname(file.originalname) || '';
      cb(null, `${unique}${ext}`);
    },
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
} as const;

const invalidPurposeExample = {
  code: 'UPLOAD_INVALID_PURPOSE',
  message: 'purpose must be one of: avatar, quiz',
};

const unsupportedMediaTypeExample = {
  code: 'UPLOAD_UNSUPPORTED_MEDIA_TYPE',
  message: 'Declared MIME "application/pdf" is not allowed for purpose "avatar".',
  allowed: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
};

const payloadTooLargeExample = {
  code: 'UPLOAD_FILE_TOO_LARGE',
  message: 'File exceeds 5242880 bytes for purpose "avatar".',
  maxBytes: 5_242_880,
  actualBytes: 9_000_000,
};

const noFileExample = {
  code: 'UPLOAD_NO_FILE',
  message: 'Multipart field "file" is required.',
};

const providerUnavailableExample = {
  code: 'UPLOAD_PROVIDER_UNAVAILABLE',
  message: 'Storage provider rejected the upload. Please retry shortly.',
};

const ownershipBindFailedExample = {
  code: 'UPLOAD_OWNERSHIP_BIND_FAILED',
  message: 'Failed to bind uploaded asset to owner.',
};

const tooManyRequestsExample = {
  statusCode: 429,
  message: 'ThrottlerException: Too Many Requests',
};

const unauthorizedExample = {
  statusCode: 401,
  message: 'Unauthorized',
};

@ApiTags('uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadController {
  constructor(
    private readonly uploadApplicationService: UploadApplicationService,
    @Optional() private readonly presenter: UploadPresenter = new UploadPresenter(),
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', fileInterceptorOptions), CleanupTempFileInterceptor)
  @ApiOperation({
    summary: 'Upload an image (avatar or quiz cover)',
    description:
      'Returns the storage public_id the client should echo back when patching the entity.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'purpose'],
      properties: {
        file: { type: 'string', format: 'binary' },
        purpose: { type: 'string', enum: ['avatar', 'quiz'] },
      },
    },
  })
  @ApiCreatedResource(UploadFileResponseDto, {
    description: 'Asset uploaded and bound to the caller.',
  })
  @ApiBadRequestResponse({
    description: 'Missing file or invalid `purpose` value.',
    examples: {
      invalidPurpose: { summary: 'invalid purpose', value: invalidPurposeExample },
      noFile: { summary: 'missing file field', value: noFileExample },
    },
  })
  @ApiUnauthorizedResponse({ example: unauthorizedExample })
  @ApiPayloadTooLargeResponse({
    description: 'File exceeds the per-purpose size cap.',
    example: payloadTooLargeExample,
  })
  @ApiUnsupportedMediaTypeResponse({
    description: 'Declared MIME not in the allowlist.',
    example: unsupportedMediaTypeExample,
  })
  @ApiTooManyRequestsResponse({
    description: 'Rate limit exceeded (20 req / 60 s / user).',
    example: tooManyRequestsExample,
  })
  @ApiServiceUnavailableResponse({
    description: 'Storage provider rejected the upload after retries.',
    example: providerUnavailableExample,
  })
  @ApiInternalServerErrorResponse({
    description: 'Upload succeeded but ownership bind failed.',
    example: ownershipBindFailedExample,
  })
  async upload(
    @CurrentUser() user: JwtPayload,
    @Body() body: UploadFileRequestDto,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          // Multer uses diskStorage (file.path, no file.buffer), so skip
          // Nest's buffer-only magic-number check here; UploadApplicationService
          // performs full magic-byte sniffing on the temp file bytes.
          new FileTypeValidator({
            fileType: ALLOWED_IMAGE_MIME_REGEX,
            skipMagicNumbersValidation: true,
          }),
          new MaxFileSizeValidator({ maxSize: MAX_UPLOAD_BYTES }),
        ],
      }),
    )
    file: Express.Multer.File,
  ): Promise<ReturnType<UploadPresenter['upload']>> {
    const result = await this.uploadApplicationService.uploadAvatarOrQuizCover({
      ownerId: user.sub,
      purpose: body.purpose,
      file,
    });

    return this.presenter.upload({
      publicId: result.publicId,
      url: result.url,
      bytes: result.bytes,
      format: result.format,
      width: result.width,
      height: result.height,
      purpose: body.purpose,
    });
  }

  @Post('sign')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Issue a signed upload URL',
    description:
      'Returns a signed upload URL the client uses to upload the file directly ' +
      'to storage. The bytes never traverse this application server, which removes ' +
      'the upload as a scaling bottleneck and shrinks the request payload hitting the API. ' +
      'After the client uploads the file, it MUST call the bind endpoint to attach the ' +
      'returned `publicId` to its account — see `POST /uploads/bind`.',
  })
  @ApiCreatedResource(SignUploadResponseDto, {
    description: 'Signed upload envelope issued.',
  })
  @ApiBadRequestResponse({
    description: 'Invalid `purpose` value.',
    examples: {
      invalidPurpose: { summary: 'invalid purpose', value: invalidPurposeExample },
    },
  })
  @ApiUnauthorizedResponse({ example: unauthorizedExample })
  @ApiTooManyRequestsResponse({
    description: 'Rate limit exceeded (20 req / 60 s / user).',
    example: tooManyRequestsExample,
  })
  @ApiInternalServerErrorResponse({
    description: 'Storage provider rejected the signature request.',
    example: {
      code: 'UPLOAD_SIGN_FAILED',
      message: 'Failed to issue a signed upload URL. Please retry.',
    },
  })
  async signUpload(
    @CurrentUser() user: JwtPayload,
    @Body() body: SignUploadRequestDto,
  ): Promise<ReturnType<UploadPresenter['signUpload']>> {
    const signed = await this.uploadApplicationService.signUpload({
      ownerId: user.sub,
      purpose: body.purpose,
      contentType: body.contentType,
      contentLength: body.contentLength,
      ...(body.expiresInSeconds !== undefined ? { expiresInSeconds: body.expiresInSeconds } : {}),
    });
    return this.presenter.signUpload({
      uploadUrl: signed.uploadUrl,
      publicId: signed.publicId,
      expiresAt: signed.expiresAt,
      folder: signed.folder,
      contentType: signed.contentType,
      contentLength: signed.contentLength,
    });
  }

  @Post('bind')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Bind a previously uploaded asset to the authenticated user',
    description:
      'Called by the client after it has uploaded a file directly to storage via ' +
      'a presigned PUT URL (returned by `POST /uploads/sign`). Verifies object existence ' +
      'in storage and persists the ownership row so subsequent entity writes that reference ' +
      'this `publicId` pass the ownership gate.',
  })
  @ApiOkResource(BindUploadResponseDto, {
    description: 'Asset bound to the caller.',
  })
  @ApiBadRequestResponse({
    description: 'Invalid `purpose` or `publicId` value.',
    examples: {
      invalidPurpose: { summary: 'invalid purpose', value: invalidPurposeExample },
    },
  })
  @ApiUnauthorizedResponse({ example: unauthorizedExample })
  @ApiNotFoundResponse({
    description: 'No uploaded object exists in storage for the supplied `publicId`.',
    example: {
      code: 'UPLOAD_ASSET_NOT_FOUND',
      message:
        'No uploaded asset matches publicId "quiz-app/avatars/u/forged". Complete the upload first or supply a publicId returned by the storage provider.',
    },
  })
  @ApiTooManyRequestsResponse({
    description: 'Rate limit exceeded (30 req / 60 s / user).',
    example: tooManyRequestsExample,
  })
  @ApiInternalServerErrorResponse({
    description: 'The asset could not be bound (e.g. already bound to a different owner).',
    example: ownershipBindFailedExample,
  })
  async bindUpload(
    @Body() body: BindUploadRequestDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<ReturnType<UploadPresenter['bindUpload']>> {
    await this.uploadApplicationService.bindAsset({
      ownerId: user.sub,
      publicId: body.publicId,
      purpose: body.purpose,
    });
    return this.presenter.bindUpload({
      publicId: body.publicId,
      bound: true,
      purpose: body.purpose,
      ownerId: user.sub,
    });
  }
}

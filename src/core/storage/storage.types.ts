export const UPLOAD_PURPOSES = ['avatar', 'quiz'] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

export interface UploadInput {
  readonly buffer: Buffer;
  readonly mime: string;
  readonly bytes: number;
  readonly purpose: UploadPurpose;
  readonly ownerId: string;
}

export interface UploadResult {
  readonly publicId: string;
  readonly url: string;
  readonly bytes: number;
  readonly format: string;
  readonly width?: number;
  readonly height?: number;
}

export interface SignedUpload {
  readonly uploadUrl: string;
  readonly publicId: string;
  readonly expiresAt: string;
  readonly folder: string;
  readonly contentType: string;
  readonly contentLength: number;
}

export interface HeadObjectResult {
  readonly exists: boolean;
  readonly contentType?: string;
  readonly contentLength?: number;
}

export class StorageProviderError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'StorageProviderError';
  }
}

export interface StoragePort {
  upload(input: UploadInput): Promise<UploadResult>;
  delete(publicId: string): Promise<void>;
  headObject(publicId: string): Promise<HeadObjectResult>;
  getObjectHeaderBytes?(publicId: string, maxBytes?: number): Promise<Buffer | null>;
  deriveUrl(publicId: string, purpose: UploadPurpose): string;

  ping(): Promise<void>;
  createSignedUpload(input: {
    readonly ownerId: string;
    readonly purpose: UploadPurpose;
    readonly contentType: string;
    readonly contentLength: number;
    readonly expiresInSeconds: number;
  }): Promise<SignedUpload>;
}

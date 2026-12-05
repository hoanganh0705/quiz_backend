import type { UploadPurpose } from '../storage.types';

export interface UploadPolicy {
  readonly folder: string;
  readonly maxBytes: number;
  readonly allowedMime: ReadonlySet<string>;
}

export const UPLOAD_POLICY: Record<UploadPurpose, UploadPolicy> = {
  avatar: {
    folder: 'quiz-app/avatars',
    maxBytes: 5 * 1024 * 1024,
    allowedMime: new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  },
  quiz: {
    folder: 'quiz-app/quizzes',
    maxBytes: 8 * 1024 * 1024,
    allowedMime: new Set(['image/jpeg', 'image/png', 'image/webp']),
  },
};

export const MAX_UPLOAD_BYTES = Math.max(...Object.values(UPLOAD_POLICY).map((p) => p.maxBytes));

export const ALL_ALLOWED_UPLOAD_MIMES: ReadonlySet<string> = new Set(
  Object.values(UPLOAD_POLICY).flatMap((p) => Array.from(p.allowedMime)),
);

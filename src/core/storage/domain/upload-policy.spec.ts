/**
 * Snapshot test for the upload policy table.
 *
 * The `UPLOAD_POLICY` constant is the single source of truth for per-
 * purpose limits. Storage parameters, MIME allowlists, and
 * byte caps are read by the upload application service, the upload
 * controller's `ParseFilePipe`, and the concrete adapters. Any drift
 * between layers surfaces here as a snapshot diff.
 */
import { UPLOAD_POLICY, MAX_UPLOAD_BYTES, ALL_ALLOWED_UPLOAD_MIMES } from './upload-policy';

describe('UPLOAD_POLICY', () => {
  it('avatar: 5 MB cap, JPEG/PNG/WEBP/GIF', () => {
    expect(UPLOAD_POLICY.avatar).toMatchObject({
      folder: 'quiz-app/avatars',
      maxBytes: 5 * 1024 * 1024,
    });
    expect(Array.from(UPLOAD_POLICY.avatar.allowedMime).sort()).toEqual([
      'image/gif',
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
  });

  it('quiz: 8 MB cap, JPEG/PNG/WEBP (no GIF)', () => {
    expect(UPLOAD_POLICY.quiz).toMatchObject({
      folder: 'quiz-app/quizzes',
      maxBytes: 8 * 1024 * 1024,
    });
    expect(Array.from(UPLOAD_POLICY.quiz.allowedMime).sort()).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
  });

  it('SVG is excluded from both purposes (XSS risk)', () => {
    expect(UPLOAD_POLICY.avatar.allowedMime.has('image/svg+xml')).toBe(false);
    expect(UPLOAD_POLICY.quiz.allowedMime.has('image/svg+xml')).toBe(false);
  });

  it('derives MAX_UPLOAD_BYTES and ALL_ALLOWED_UPLOAD_MIMES from UPLOAD_POLICY', () => {
    expect(MAX_UPLOAD_BYTES).toBe(8 * 1024 * 1024);
    expect(Array.from(ALL_ALLOWED_UPLOAD_MIMES).sort()).toEqual([
      'image/gif',
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
  });
});

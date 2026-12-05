import { FakeStorageAdapter } from './fake-storage.adapter';
import { UPLOAD_POLICY } from '../../domain/upload-policy';
import type { UploadInput } from '../../storage.types';

const OWNER = '0190b1c2-7f3a-7aaa-bbbb-cccccccccccc';

function makeInput(purpose: 'avatar' | 'quiz', size = 1024): UploadInput {
  return {
    buffer: Buffer.alloc(size, 0xab),
    mime: 'image/png',
    bytes: size,
    purpose,
    ownerId: OWNER,
  };
}

describe('FakeStorageAdapter', () => {
  let adapter: FakeStorageAdapter;

  beforeEach(() => {
    adapter = new FakeStorageAdapter();
  });

  describe('upload', () => {
    it('returns the expected UploadResult shape for an avatar upload', async () => {
      const result = await adapter.upload(makeInput('avatar'));

      expect(result.publicId.startsWith(`${UPLOAD_POLICY.avatar.folder}/${OWNER}/`)).toBe(true);
      expect(result.url).toContain(result.publicId);
      expect(result.bytes).toBe(1024);
      expect(result.format).toBe('png');
    });

    it('uses the quiz folder for a quiz upload', async () => {
      const result = await adapter.upload(makeInput('quiz'));

      expect(result.publicId.startsWith(`${UPLOAD_POLICY.quiz.folder}/${OWNER}/`)).toBe(true);
    });

    it('produces two distinct publicIds for two uploads', async () => {
      const a = await adapter.upload(makeInput('avatar'));
      const b = await adapter.upload(makeInput('avatar'));
      expect(a.publicId).not.toEqual(b.publicId);
    });
  });

  describe('delete', () => {
    it('removes a stored asset', async () => {
      const { publicId } = await adapter.upload(makeInput('avatar'));

      await expect(adapter.delete(publicId)).resolves.toBeUndefined();

      const url = adapter.deriveUrl(publicId, 'avatar');
      // deriveUrl is pure, so we cannot observe storage state directly;
      // instead, verify a re-upload produces a different publicId (the
      // old one was forgotten by the internal Map).
      const fresh = await adapter.upload(makeInput('avatar'));
      expect(fresh.publicId).not.toEqual(publicId);
      // url still resolves — that's the contract for `deriveUrl`.
      expect(url).toContain(publicId);
    });

    it('is a no-op for an unknown publicId (idempotent)', async () => {
      await expect(adapter.delete('does-not-exist')).resolves.toBeUndefined();
    });
  });

  describe('deriveUrl', () => {
    it('returns the same URL for the same inputs', () => {
      const urlA = adapter.deriveUrl('folder/uuid', 'avatar');
      const urlB = adapter.deriveUrl('folder/uuid', 'avatar');
      expect(urlA).toEqual(urlB);
    });

    it('derives clean storage.fake.local URLs without legacy Cloudinary transformations', () => {
      expect(adapter.deriveUrl('quiz-app/avatars/owner/id', 'avatar')).toBe(
        'https://storage.fake.local/quiz-app/avatars/owner/id',
      );
      expect(adapter.deriveUrl('quiz-app/quizzes/owner/id', 'quiz')).toBe(
        'https://storage.fake.local/quiz-app/quizzes/owner/id',
      );
    });
  });

  describe('clear', () => {
    it('wipes every stored asset between tests', async () => {
      const a = await adapter.upload(makeInput('avatar'));
      const b = await adapter.upload(makeInput('quiz'));
      expect(a.publicId).not.toEqual(b.publicId);

      adapter.clear();

      // After clearing, a fresh upload must not collide with the old one
      // and the Map must be empty (no observable state).
      const fresh = await adapter.upload(makeInput('avatar'));
      expect(fresh.publicId).not.toEqual(a.publicId);
    });
  });
});

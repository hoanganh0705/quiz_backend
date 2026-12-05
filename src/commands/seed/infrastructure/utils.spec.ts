import {
  assertUniqueBy,
  normalizeCategorySeeds,
  normalizeEmail,
  normalizeSlug,
  normalizeTagSeeds,
  normalizeUserSeeds,
  normalizeUsername,
  resolveBcryptRounds,
} from './utils';

describe('seed infrastructure utils', () => {
  describe('normalizeSlug', () => {
    it('lowercases, trims, strips invalid characters, and collapses hyphens', () => {
      expect(normalizeSlug('  Hello, World!!  ')).toBe('hello-world');
      expect(normalizeSlug('System---Design 101')).toBe('system-design-101');
    });

    it('throws when normalization produces an empty slug', () => {
      expect(() => normalizeSlug('   !!!   ')).toThrow(/Invalid slug/);
    });
  });

  describe('assertUniqueBy', () => {
    it('passes for distinct keys and throws on duplicates', () => {
      expect(() => assertUniqueBy([{ id: 'a' }, { id: 'b' }], (x) => x.id, 'id')).not.toThrow();
      expect(() => assertUniqueBy([{ id: 'a' }, { id: 'a' }], (x) => x.id, 'id')).toThrow(
        /Duplicate id in seed payload: a/,
      );
    });
  });

  describe('seed normalizers', () => {
    it('normalizes user, category, and tag seeds consistently', () => {
      expect(normalizeEmail(' Admin@Quiz.Local ')).toBe('admin@quiz.local');
      expect(normalizeUsername(' Admin_Master ')).toBe('admin_master');

      const [user] = normalizeUserSeeds([
        {
          email: ' Admin@Quiz.Local ',
          username: ' Admin_Master ',
          password: 'pw',
          role: 'admin',
          displayName: ' Quiz Admin ',
          bio: ' Bio ',
          avatarUrl: ' https://example.com/a.png ',
        },
      ]);
      expect(user).toEqual({
        email: 'admin@quiz.local',
        username: 'admin_master',
        password: 'pw',
        role: 'admin',
        displayName: 'Quiz Admin',
        bio: 'Bio',
        avatarUrl: 'https://example.com/a.png',
        settings: {},
      });

      const [cat] = normalizeCategorySeeds([
        { name: ' Web Dev ', slug: '', description: ' Desc ', imageUrl: ' https://img ' },
      ]);
      expect(cat.slug).toBe('web-dev');

      const [tag] = normalizeTagSeeds([{ name: ' World History ', slug: '' }]);
      expect(tag.slug).toBe('world-history');
    });
  });

  describe('resolveBcryptRounds', () => {
    it('defaults to 12 and respects BCRYPT_ROUNDS env var', () => {
      expect(resolveBcryptRounds({})).toBe(12);
      expect(resolveBcryptRounds({ BCRYPT_ROUNDS: '10' })).toBe(10);
      expect(resolveBcryptRounds({ BCRYPT_ROUNDS: 'invalid' })).toBe(12);
    });
  });
});

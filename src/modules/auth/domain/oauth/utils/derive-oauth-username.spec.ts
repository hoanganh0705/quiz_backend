import { generateUuidV7 } from '@/common/utils/id-generator';

import { deriveOAuthUsername } from './derive-oauth-username';

describe('deriveOAuthUsername', () => {
  it('uses the random trailing UUIDv7 bytes so same-millisecond signups do not collide', () => {
    const id1 = generateUuidV7();
    const id2 = generateUuidV7();

    // Both UUIDv7s share the same leading 8-hex timestamp prefix within 65s
    expect(id1.replace(/-/g, '').slice(0, 8)).toBe(id2.replace(/-/g, '').slice(0, 8));

    const u1 = deriveOAuthUsername('alex@gmail.com', id1);
    const u2 = deriveOAuthUsername('alex@company.com', id2);

    expect(u1).toBe(`alex_${id1.replace(/-/g, '').slice(-8)}`);
    expect(u2).toBe(`alex_${id2.replace(/-/g, '').slice(-8)}`);
    expect(u1).not.toBe(u2);
  });

  it('falls back to user_<suffix> when email local part has no alphanumeric characters', () => {
    const id = '019f5e13-1fca-76c3-b5a6-6215aec50db1';
    expect(deriveOAuthUsername('...@example.com', id)).toBe('user_aec50db1');
  });
});

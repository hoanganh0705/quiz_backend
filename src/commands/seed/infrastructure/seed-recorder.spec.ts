import { recorder, renderSeedRecordMarkdown } from './seed-recorder';

describe('seed-recorder', () => {
  afterEach(() => {
    recorder.clear();
  });

  it('returns empty string when no records are buffered', () => {
    expect(renderSeedRecordMarkdown()).toBe('');
  });

  it('redacts passwords and omits curl login snippets when redactCredentials is true', () => {
    recorder.record({
      kind: 'Users',
      id: 'admin_master',
      fields: {
        username: 'admin_master',
        email: 'admin@quiz.local',
        password: 'SuperSecretPassword!',
        role: 'admin',
        displayName: 'Quiz | Admin\nMaster',
      },
    });

    const prodMd = renderSeedRecordMarkdown({
      redactCredentials: true,
      generatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(prodMd).not.toContain('SuperSecretPassword!');
    expect(prodMd).toContain('[REDACTED]');
    expect(prodMd).not.toContain('Quick login snippets');
    expect(prodMd).toContain('Quiz \\| Admin Master');

    const devMd = renderSeedRecordMarkdown({
      redactCredentials: false,
      generatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(devMd).toContain('SuperSecretPassword!');
    expect(devMd).toContain('Quick login snippets');
  });
});

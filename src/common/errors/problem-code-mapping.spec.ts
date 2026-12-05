import * as fs from 'node:fs';
import * as path from 'node:path';

import { ProblemCodeMapping } from './problem-code-mapping';

function collectSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('ProblemCodeMapping completeness', () => {
  it('maps every static BaseDomainException code declared under src/', () => {
    const srcRoot = path.resolve(__dirname, '../..');
    const files = collectSourceFiles(srcRoot);
    const unmapped: Array<{ code: string; file: string }> = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      if (!content.includes('BaseDomainException')) continue;

      const pattern = /readonly\s+code\s*(?::\s*string\s*)?=\s*['"]([A-Z0-9_]+)['"]/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(content)) !== null) {
        const code = match[1];
        if (!(code in ProblemCodeMapping)) {
          unmapped.push({ code, file: path.relative(srcRoot, file) });
        }
      }
    }

    expect(unmapped).toEqual([]);
  });
});

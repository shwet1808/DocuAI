import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { writeReportAtomically } from '../../src/tools/fileSystem.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'docuai-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('writeReportAtomically', () => {
  it('creates parent directories and writes the report', async () => {
    const target = join(makeTempDir(), 'nested', 'output', 'report.txt');

    await writeReportAtomically('first report', target);

    expect(readFileSync(target, 'utf-8')).toBe('first report');
  });

  it('overwrites an existing report atomically', async () => {
    const target = join(makeTempDir(), 'report.txt');

    await writeReportAtomically('old report', target);
    await writeReportAtomically('new report', target);

    expect(readFileSync(target, 'utf-8')).toBe('new report');
  });
});

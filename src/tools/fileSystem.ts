// =============================================================================
// fileSystem.ts
// Atomic file writer for generated reports.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { REPORT_OUTPUT_PATH } from '../config.js';

/** Writes the report atomically using a unique temp file and rename. */
export async function writeReportAtomically(
  content: string,
  relativePath: string = REPORT_OUTPUT_PATH,
): Promise<void> {
  const absolutePath = resolve(relativePath);
  const tmpPath = `${absolutePath}.${process.pid}.${randomUUID()}.tmp`;

  await mkdir(dirname(absolutePath), { recursive: true });

  try {
    await writeFile(tmpPath, content, 'utf-8');
    await rename(tmpPath, absolutePath);
  } catch (error: unknown) {
    try {
      await rm(tmpPath, { force: true });
    } catch (cleanupError: unknown) {
      console.error('Failed to remove temporary report file:', cleanupError);
    }
    throw error;
  }
}

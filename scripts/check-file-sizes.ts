// =============================================================================
// check-file-sizes.ts
// Scans docs/ and src/ directories to enforce file-size limits.
//
// Rules (from docs/FILE_SIZE_RULEBOOK.md):
//   - Markdown docs in docs/   → max 300 lines (tolerance: +30 = warn, not error)
//   - TypeScript/JS source     → max 500 lines (no tolerance — hard error)
//
// Exit code:
//   0 → all files within limits (warnings are OK)
//   1 → one or more files exceed the hard limit
// =============================================================================

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Get standard cross-platform __dirname for ES modules
// This resolves IDE errors where import.meta.dirname is not supported or defined.
const __dirname = dirname(fileURLToPath(import.meta.url));

const DOCS_DIR = join(__dirname, "..", "docs");
const MAX_DOC_LINES = 300;
const DOC_TOLERANCE = 30;
const MAX_CODE_LINES = 500;

let warnings = 0;
let errors = 0;

/**
 * Counts the number of lines in a file.
 * @param path - Absolute path to the file
 */
function countLines(path: string): number {
  return readFileSync(path, "utf-8").split("\n").length;
}

/**
 * Recursively scans a directory and checks file sizes.
 *
 * @param dir    - Absolute path to the directory
 * @param isCode - Whether checking source files or docs
 */
function scan(dir: string, isCode: boolean): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", "dist", ".git", ".firecrawl", ".mastra", "archive"].includes(entry.name)) continue;
      scan(fullPath, isCode);
    } else {
      const max = isCode ? MAX_CODE_LINES : MAX_DOC_LINES;
      const tolerance = isCode ? 0 : DOC_TOLERANCE;
      const ext = entry.name.split(".").pop() ?? "";
      const isTarget = isCode
        ? ["ts", "tsx", "js", "jsx"].includes(ext)
        : ext === "md";

      if (!isTarget) continue;
      if (entry.name === "DOC_FORMATS.md") continue;

      const lines = countLines(fullPath);
      const relPath = relative(join(__dirname, ".."), fullPath);

      if (lines > max + tolerance) {
        console.error(`  ERROR: ${relPath} has ${lines} lines (max ${max}+${tolerance})`);
        errors++;
      } else if (lines > max && tolerance > 0) {
        console.warn(`  WARN: ${relPath} has ${lines} lines (condense, do not split)`);
        warnings++;
      }
    }
  }
}

console.log("Checking file sizes...\n");
scan(DOCS_DIR, false);

const srcDir = join(__dirname, "..", "src");
if (existsSync(srcDir)) {
  scan(srcDir, true);
}

const testsDir = join(__dirname, "..", "tests");
if (existsSync(testsDir)) {
  scan(testsDir, true);
}

const scriptsDir = join(__dirname, "..", "scripts");
if (existsSync(scriptsDir)) {
  scan(scriptsDir, true);
}

console.log(`\n${errors} error(s), ${warnings} warning(s)`);
process.exit(errors > 0 ? 1 : 0);

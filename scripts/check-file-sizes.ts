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

// Import filesystem utilities from Node's built-in "node:fs" module.
// existsSync: check if a path exists without throwing
// readFileSync: read a file synchronously as a string
// readdirSync: list directory entries
// statSync: get file/directory metadata
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

// ---------------------------------------------------------------------------
// Configuration — mirrors docs/FILE_SIZE_RULEBOOK.md
// ---------------------------------------------------------------------------

const DOCS_DIR = join(import.meta.dirname, "..", "docs");
const MAX_DOC_LINES = 300;   // Hard limit for .md files in docs/
const DOC_TOLERANCE = 30;    // Extra lines before a warning becomes an error
const MAX_CODE_LINES = 500;  // Hard limit for .ts/.js source files

// Counters to track how many issues were found during the scan
let warnings = 0;
let errors = 0;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Counts the number of lines in a file.
 * @param path - Absolute path to the file
 * @returns Number of newline-delimited lines
 */
function countLines(path: string): number {
  return readFileSync(path, "utf-8").split("\n").length;
}

/**
 * Recursively scans a directory and checks file sizes.
 *
 * @param dir    - Absolute path to the directory to scan
 * @param isCode - true = check .ts/.js files against MAX_CODE_LINES
 *                 false = check .md files against MAX_DOC_LINES
 */
function scan(dir: string, isCode: boolean): void {
  // Skip if the directory doesn't exist (e.g. docs/ not yet created)
  if (!existsSync(dir)) return;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      // Skip directories that should never be scanned
      const SKIP_DIRS = ["node_modules", "dist", ".git", ".firecrawl", ".mastra", "archive"];
      if (SKIP_DIRS.includes(entry.name)) continue;
      scan(fullPath, isCode); // Recurse into subdirectory
    } else {
      // Determine the file extension safely (pop() returns string|undefined)
      const ext = entry.name.split(".").pop() ?? "";

      // Decide whether this file type should be checked
      const isTarget = isCode
        ? ["ts", "tsx", "js", "jsx"].includes(ext)
        : ext === "md";

      if (!isTarget) continue;

      // DOC_FORMATS.md is allowed to be long — it defines format examples
      if (entry.name === "DOC_FORMATS.md") continue;

      const lines = countLines(fullPath);
      const max = isCode ? MAX_CODE_LINES : MAX_DOC_LINES;
      const tolerance = isCode ? 0 : DOC_TOLERANCE;

      // Path relative to project root — for readable console output
      const relPath = relative(join(import.meta.dirname, ".."), fullPath);

      if (lines > max + tolerance) {
        // Hard error: file is too large even with tolerance
        console.error(`  ERROR: ${relPath} has ${lines} lines (max ${max}+${tolerance})`);
        errors++;
      } else if (lines > max && tolerance > 0) {
        // Soft warning: file is over the limit but within the tolerance band
        console.warn(`  WARN:  ${relPath} has ${lines} lines (condense, do not split)`);
        warnings++;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Run the scan
// ---------------------------------------------------------------------------

console.log("Checking file sizes...\n");

// 1. Check documentation files
scan(DOCS_DIR, false);

// 2. Check source files
const srcDir = join(import.meta.dirname, "..", "src");
if (existsSync(srcDir)) {
  scan(srcDir, true);
}

// 3. Check script files (this file itself is included — keep it concise)
const scriptsDir = join(import.meta.dirname, "..", "scripts");
if (existsSync(scriptsDir)) {
  scan(scriptsDir, true);
}

// Print summary and exit with appropriate code
console.log(`\n${errors} error(s), ${warnings} warning(s)`);
process.exit(errors > 0 ? 1 : 0);

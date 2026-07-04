// =============================================================================
// validate-docs.ts
// Validates that all markdown files in docs/ meet structural requirements:
//   1. Decision files (in docs/decisions/) must have YAML frontmatter
//   2. All .md files (except README.md / DOC_FORMATS.md) should link to AGENTS.md
//   3. Every decision file should appear in docs/decisions/README.md index
//
// Exit code:
//   0 → all docs pass validation
//   1 → one or more violations found
// =============================================================================

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = join(__dirname, "..", "docs");
const DECISIONS_DIR = join(DOCS_DIR, "decisions");

// Counter for hard violations (errors that fail the build)
let violations = 0;

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

/**
 * Checks that decision files have YAML frontmatter (--- ... ---).
 * Only decision files (in a decisions/ subdirectory) are required to have it.
 *
 * @param path    - Absolute path to the markdown file (used for error messages)
 * @param content - Full text content of the file
 */
function checkFrontmatter(path: string, content: string): void {
  const hasFrontmatter = content.startsWith("---");
  if (!hasFrontmatter && path.includes("decisions/")) {
    console.error(`${path}: missing YAML frontmatter (required for decisions)`);
    violations++;
  }
}

/**
 * Checks that every non-root markdown file links back to AGENTS.md.
 * This ensures all docs are reachable from the main agent instructions.
 *
 * @param path    - Absolute path to the markdown file
 * @param content - Full text content of the file
 */
function checkBreadcrumb(path: string, content: string): void {
  // Use forward-slash safe basename extraction (works on Windows + Linux)
  const filename = path.replace(/\\/g, "/").split("/").pop() ?? "";

  // Root-level files don't need a breadcrumb
  if (filename === "README.md" || filename === "DOC_FORMATS.md") return;

  if (!content.includes("AGENTS.md") && !content.includes("[AGENTS.md]")) {
    console.warn(`${path}: missing breadcrumb link to AGENTS.md`);
  }
}

/**
 * Checks that every .md file in docs/decisions/ is listed in the decisions index.
 * The index lives at docs/decisions/README.md.
 */
function checkDecisionsIndex(): void {
  const indexPath = join(DECISIONS_DIR, "README.md");
  if (!existsSync(indexPath)) return;

  const indexContent = readFileSync(indexPath, "utf-8");

  // Get all decision files (any .md except the index itself)
  const files = readdirSync(DECISIONS_DIR).filter(
    (f) => f.endsWith(".md") && f !== "README.md",
  );

  for (const f of files) {
    const name = f.replace(".md", "");
    if (!indexContent.includes(name)) {
      console.warn(`${indexPath}: decision "${name}" not listed in index`);
    }
  }
}

/**
 * Recursively walks a directory and validates all .md files found.
 *
 * @param dir - Absolute path to the directory to walk
 */
function walkDocs(dir: string): void {
  if (!existsSync(dir)) return;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      walkDocs(fullPath); // Recurse into subdirectory
    } else if (entry.name.endsWith(".md")) {
      const content = readFileSync(fullPath, "utf-8");
      checkFrontmatter(fullPath, content);
      checkBreadcrumb(fullPath, content);
    }
  }
}

// ---------------------------------------------------------------------------
// Run validation
// ---------------------------------------------------------------------------

console.log("Validating docs...");
walkDocs(DOCS_DIR);
checkDecisionsIndex();

if (violations > 0) {
  console.error(`\n${violations} violation(s) found.`);
  process.exit(1);
}
console.log("All docs pass validation.");

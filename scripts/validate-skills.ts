// =============================================================================
// validate-skills.ts
// Validates that all SKILL.md files in .agents/skills/ have correct structure.
//
// Each skill directory must contain a SKILL.md with:
//   - YAML frontmatter (--- ... ---) at the top
//   - A "name" field matching the directory name
//   - A "description" field
//
// Exit code:
//   0 → all SKILL.md files pass validation
//   1 → one or more violations found
// =============================================================================

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// All directories to scan for skill subdirectories
const SKILLS_DIRS = [join(__dirname, "..", ".agents", "skills")];

// Counter for hard violations
let violations = 0;

// ---------------------------------------------------------------------------
// Type definitions
// ---------------------------------------------------------------------------

/**
 * The parsed YAML frontmatter from a SKILL.md file.
 * Only the fields we care about (name, description) are typed.
 * Other fields are captured by the index signature.
 */
interface SkillFrontmatter {
  name?: string;
  description?: string;
  [key: string]: string | undefined; // Allow other arbitrary YAML keys
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Finds all SKILL.md files inside a skills base directory.
 * Looks one level deep: base/<skill-name>/SKILL.md
 *
 * @param base - Absolute path to the skills root directory
 * @returns    - Array of absolute paths to found SKILL.md files
 */
function walkSkills(base: string): string[] {
  if (!existsSync(base)) return [];

  const results: string[] = [];

  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const skillPath = join(base, entry.name, "SKILL.md");
      if (existsSync(skillPath)) results.push(skillPath);
    }
  }

  return results;
}

/**
 * Parses YAML frontmatter from the top of a markdown file.
 * Supports simple "key: value" YAML (no nested objects or arrays).
 *
 * @param content - Full text content of a .md file
 * @returns       - Parsed key-value map, or null if no frontmatter found
 */
function parseFrontmatter(content: string): SkillFrontmatter | null {
  // Frontmatter must start at line 1 and be wrapped in --- delimiters
  // Use \r?\n to handle both Unix (LF) and Windows (CRLF) line endings
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;

  const yaml: SkillFrontmatter = {};

  // Parse each "key: value" line in the frontmatter block
  // Split on both LF and CRLF to handle Windows line endings
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.+)$/);
    if (kv && kv[1] && kv[2]) {
      yaml[kv[1]] = kv[2].trim();
    }
  }

  return yaml;
}

/**
 * Validates a single SKILL.md file against the required structure.
 *
 * @param path - Absolute path to the SKILL.md file
 */
function validateSkill(path: string): void {
  const content = readFileSync(path, "utf-8");
  const yaml = parseFrontmatter(content);

  // Normalize path separators to forward slashes (Windows-safe)
  const normalizedPath = path.replace(/\\/g, "/");

  // The skill's directory name (one level up from SKILL.md)
  const pathParts = normalizedPath.split("/");
  const dirName = pathParts.at(-2) ?? "";

  if (!yaml) {
    console.error(`${path}: missing YAML frontmatter (required: name, description)`);
    violations++;
    return;
  }

  // Validate "name" field
  if (!yaml["name"]) {
    console.error(`${path}: missing "name" in frontmatter`);
    violations++;
  } else if (yaml["name"] !== dirName) {
    console.error(`${path}: name "${yaml["name"]}" does not match directory "${dirName}"`);
    violations++;
  }

  // Validate "description" field
  if (!yaml["description"]) {
    console.error(`${path}: missing "description" in frontmatter`);
    violations++;
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main(): void {
  // Collect all SKILL.md paths across all configured skill directories
  const files: string[] = [];
  for (const dir of SKILLS_DIRS) {
    files.push(...walkSkills(dir));
  }

  // Validate each one
  for (const f of files) validateSkill(f);

  if (violations === 0) {
    console.log("All SKILL.md files pass validation.");
    process.exit(0);
  }

  console.log(`\n${violations} violation(s).`);
  process.exit(1);
}

main();

// =============================================================================
// config.ts
// Shared project constants and canonical paths.
// =============================================================================

/** Canonical location where generated reports are written. */
export const REPORT_OUTPUT_PATH = './reports/generated/report.txt';

/** Fallback OpenRouter model when OPENROUTER_MODEL is not configured. */
export const DEFAULT_OPENROUTER_MODEL = 'google/gemini-2.5-flash';

// OpenRouter reserves credit for max_tokens; override via OPENROUTER_MAX_TOKENS.
export const DEFAULT_MAX_TOKENS = 4096;

/** Abort an LLM request if OpenRouter does not respond within this window. */
export const LLM_TIMEOUT_MS = 90_000;

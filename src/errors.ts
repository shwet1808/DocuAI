// =============================================================================
// errors.ts
// Shared helpers for normalizing unknown errors.
// =============================================================================

/** Converts an unknown thrown value into a readable error message. */
export function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

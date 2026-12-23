export interface JsonRecord {
  [key: string]: unknown;
}
export function asRecord(value: unknown): JsonRecord {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}
/**
 * Claude's reasons that fast mode is off for the whole account, as its
 * initialize response reports them, rather than for one model or request.
 */
export const CLAUDE_ACCOUNT_FAST_MODE_BLOCKERS = new Set([
  "free",
  "extra_usage_disabled",
  "not_first_party",
  "disabled_by_env",
]);

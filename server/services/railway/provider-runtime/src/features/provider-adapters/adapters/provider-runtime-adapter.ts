import type { ProviderLaunchContext } from "../types";

/**
 * Web search by the provider's own tools, on unless the request turns it off
 * with `metadata.webSearch: false` (the chat's "Include web results").
 */
export function isProviderWebSearchEnabled(context: ProviderLaunchContext) {
  return context.execution.request.metadata?.webSearch !== false;
}

export function parseProviderFrame(line: string): unknown | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return { type: "runtime_log", message: trimmed };
  }
}

export function getRecord(value: unknown): Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function getString(
  record: Record<string, unknown>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

export function getStringPreservingWhitespace(
  record: Record<string, unknown>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string") return value;
  }
  return undefined;
}

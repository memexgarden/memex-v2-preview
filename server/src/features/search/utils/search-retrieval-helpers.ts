export function record(value: unknown): Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function normalizeStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/** Qdrant can return a cosine score a little above 1. */
export const clampCosine = (score: number): number =>
  Math.max(-1, Math.min(1, score));

export function parseEmbedding(value: unknown): number[] | undefined {
  if (value == null) return undefined;
  const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
  if (
    !Array.isArray(parsed) ||
    !parsed.every((item) => typeof item === "number" && Number.isFinite(item))
  ) {
    throw new Error("Invalid search embedding");
  }
  return parsed as number[];
}

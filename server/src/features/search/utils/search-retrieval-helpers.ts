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

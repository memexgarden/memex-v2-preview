export function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    throw new Error(`Invalid Qdrant ${label}`);
  }
  return value as Record<string, unknown>;
}

export type UnknownRecord = Record<string, unknown>;

export function normalizeString(rawValue: unknown, fallback: string): string {
  return typeof rawValue === "string" ? rawValue.trim() : fallback;
}

export function normalizeStringArray(rawValue: unknown): string[] {
  const values = Array.isArray(rawValue) ? rawValue : [rawValue];
  return [
    ...new Set(
      values.map((value) => normalizeString(value, "")).filter(Boolean),
    ),
  ];
}

export function isRecord(value: unknown): value is UnknownRecord {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

export function normalizePath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/|\/$/g, "");
}

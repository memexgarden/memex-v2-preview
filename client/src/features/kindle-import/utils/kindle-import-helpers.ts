export type UnknownRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

export function pickString(
  record: UnknownRecord,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

export function pickStringArray(
  record: UnknownRecord,
  keys: readonly string[],
): string[] {
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) {
      return value
        .flatMap((item) => {
          if (typeof item === "string") {
            return [item.trim()];
          }
          if (isRecord(item)) {
            const name = pickString(item, ["name", "author", "fullName"]);
            return name ? [name] : [];
          }
          return [];
        })
        .filter(Boolean);
    }
    if (typeof value === "string" && value.trim()) {
      return value
        .split(/,\s*/)
        .map((part) => part.trim())
        .filter(Boolean);
    }
  }
  return [];
}

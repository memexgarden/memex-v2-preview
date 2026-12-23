import { parseLegacyImageIdentifier } from "./legacy-images.ts";

function camelToSnakeKey(key: string): string {
  return key.replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

export function mapObjectKeysToSnake(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(mapObjectKeysToSnake);
  }
  if (value && typeof value === "object") {
    const input = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(input)) {
      output[camelToSnakeKey(key)] = mapObjectKeysToSnake(child);
    }
    return output;
  }
  return value;
}

export function cleanObject(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(cleanObject).filter((item) => item !== undefined);
  }
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const cleaned = cleanObject(child);
      if (cleaned !== undefined) {
        output[key] = cleaned;
      }
    }
    return output;
  }
  if (value === undefined) {
    return undefined;
  }
  return value;
}

export function normalizeContentType(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    return "web";
  }
  return raw;
}

export function normalizeLegacyIdForType(
  legacyId: string,
  type: string,
): string {
  const normalizedLegacyId = legacyId.trim();
  if (type === "image") {
    return parseLegacyImageIdentifier(normalizedLegacyId).legacyId;
  }
  return normalizedLegacyId;
}

export function serializeErrorForState(error: unknown): string {
  if (error instanceof Error) {
    if (error.message && error.message.trim()) {
      return error.message;
    }
    return error.name || "Unknown error";
  }

  if (typeof error === "string") {
    return error;
  }

  if (error && typeof error === "object") {
    const seen = new WeakSet<object>();
    try {
      return JSON.stringify(error, (_key, value) => {
        if (typeof value === "object" && value !== null) {
          if (seen.has(value)) {
            return "[Circular]";
          }
          seen.add(value);
        }
        return value;
      });
    } catch {
      return Object.prototype.toString.call(error);
    }
  }

  return String(error);
}

export function isStorageBucketMissingError(error: unknown): boolean {
  const message = serializeErrorForState(error).toLowerCase();
  return (
    message.includes("storage api error (404)") &&
    message.includes("bucket") &&
    message.includes("does not exist")
  );
}

export function chunkValues<T>(values: T[], size: number): T[][] {
  if (values.length === 0) {
    return [];
  }
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) {
    out.push(values.slice(i, i + size));
  }
  return out;
}

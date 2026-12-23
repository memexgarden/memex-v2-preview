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

/** Moves a stored path along when its file or a parent folder was renamed. */
export function remapPath(params: {
  currentPath: string;
  oldPath: string;
  newPath: string;
}): string {
  const currentPath = normalizePath(params.currentPath);
  const oldPath = normalizePath(params.oldPath);
  const newPath = normalizePath(params.newPath);

  if (currentPath === oldPath) {
    return newPath;
  }

  if (currentPath.startsWith(`${oldPath}/`)) {
    return normalizePath(`${newPath}/${currentPath.slice(oldPath.length + 1)}`);
  }

  return currentPath;
}

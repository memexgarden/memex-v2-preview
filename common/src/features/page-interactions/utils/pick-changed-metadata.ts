import { preserveGeneratedMedia } from "./preserve-generated-media";

export function pickChangedMetadata(
  stored: unknown,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const current =
    stored && typeof stored === "object" && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  const changed: Record<string, unknown> = {};
  for (const [key, patchValue] of Object.entries(patch ?? {})) {
    if (patchValue === undefined) continue;
    const nextValue =
      key === "media"
        ? preserveGeneratedMedia(current[key], patchValue)
        : patchValue;
    if (JSON.stringify(current[key]) !== JSON.stringify(nextValue)) {
      changed[key] = nextValue;
    }
  }
  return changed;
}

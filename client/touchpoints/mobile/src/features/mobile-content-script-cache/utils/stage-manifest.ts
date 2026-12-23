import type {
  MobileContentScriptDrawerStageManifest,
  MobileContentScriptManifest,
  MobileContentScriptStageManifest,
} from "../types";

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function parseStageManifest(
  value: unknown,
): MobileContentScriptStageManifest | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  if (!isNonEmptyString(candidate.scriptUrl)) {
    return null;
  }
  return {
    scriptUrl: candidate.scriptUrl,
    sha256: isNonEmptyString(candidate.sha256) ? candidate.sha256 : undefined,
  };
}

// A protocol 1 drawer has no chunks; a protocol 2 drawer lists them.
function parseDrawerStageManifest(
  value: unknown,
): MobileContentScriptDrawerStageManifest | null {
  const stage = parseStageManifest(value);
  if (!stage) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  const chunks: MobileContentScriptDrawerStageManifest["chunks"] = {};
  if (candidate.chunks != null) {
    if (typeof candidate.chunks !== "object") {
      return null;
    }
    for (const [chunkId, chunkValue] of Object.entries(
      candidate.chunks as Record<string, unknown>,
    )) {
      const chunk = parseStageManifest(chunkValue);
      if (!chunk) {
        return null;
      }
      chunks[chunkId] = chunk;
    }
  }
  const entryDeps = candidate.entryDeps ?? [];
  if (
    !Array.isArray(entryDeps) ||
    !entryDeps.every(
      (chunkId): chunkId is string =>
        isNonEmptyString(chunkId) && chunkId in chunks,
    )
  ) {
    return null;
  }
  return { ...stage, entryDeps, chunks };
}

export function parseStages(
  value: unknown,
): MobileContentScriptManifest["stages"] | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const candidate = value as Record<string, unknown>;
  const core = parseStageManifest(candidate.core);
  const drawer = parseDrawerStageManifest(candidate.drawer);
  return core && drawer ? { core, drawer } : undefined;
}

/**
 * The script injected first: the core stage of a staged runtime, the single
 * script otherwise.
 */
export function getFirstStageManifest(
  manifest: MobileContentScriptManifest,
): MobileContentScriptStageManifest {
  if (manifest.stages) {
    return manifest.stages.core;
  }
  if (!manifest.scriptUrl) {
    throw new Error("Mobile sidebar manifest has no script");
  }
  return { scriptUrl: manifest.scriptUrl, sha256: manifest.sha256 };
}

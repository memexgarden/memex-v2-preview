import type {
  MobileContentScriptCacheEnvelope,
  MobileContentScriptCacheMetadata,
  MobileContentScriptManifest,
  MobileContentScriptStageCacheMetadata,
} from "../types";
import {
  MOBILE_CONTENT_SCRIPT_PROTOCOL_VERSION,
  isCompatibleMetadata,
} from "./runtime-manifest";
import { getFirstStageManifest } from "./stage-manifest";

/** The drawer stage of the runtime a page runs. */
export interface DrawerTarget {
  version: string;
  drawer: MobileContentScriptStageCacheMetadata;
}

/** The drawer of a cached runtime. */
export function getCachedDrawerTarget(
  metadata: MobileContentScriptCacheMetadata | null,
): DrawerTarget {
  if (!metadata?.drawer) {
    throw new Error("Mobile sidebar runtime has no drawer stage");
  }
  return { version: metadata.version, drawer: metadata.drawer };
}

/** The drawer of the network-only runtime, if the page runs that version. */
export function getNetworkDrawerTarget(
  manifest: MobileContentScriptManifest | null,
  runtimeVersion: string | undefined,
): DrawerTarget {
  if (
    manifest?.stages &&
    (!runtimeVersion || manifest.version === runtimeVersion)
  ) {
    return { version: manifest.version, drawer: manifest.stages.drawer };
  }
  throw new Error("Mobile sidebar runtime has no drawer stage");
}

export function hasStoredSource(
  metadata: Pick<MobileContentScriptCacheMetadata, "source" | "sourceFileUri">,
): boolean {
  return Boolean(metadata.sourceFileUri || metadata.source?.trim());
}

/** Whether the cached runtime has the same scripts as the manifest. */
export function matchesManifest(
  current: MobileContentScriptCacheMetadata,
  manifest: MobileContentScriptManifest,
): boolean {
  const firstStage = getFirstStageManifest(manifest);
  return (
    current.version === manifest.version &&
    current.scriptUrl === firstStage.scriptUrl &&
    current.sha256 === firstStage.sha256 &&
    current.drawer?.scriptUrl === manifest.stages?.drawer.scriptUrl &&
    current.drawer?.sha256 === manifest.stages?.drawer.sha256
  );
}

/** The cached runtime a page runs: the given version, else the first one. */
export function selectRuntimeMetadata(
  candidates: (MobileContentScriptCacheMetadata | null | undefined)[],
  runtimeVersion: string | undefined,
): MobileContentScriptCacheMetadata | null {
  if (!runtimeVersion) {
    return candidates.find((candidate) => candidate != null) ?? null;
  }
  return (
    candidates.find((candidate) => candidate?.version === runtimeVersion) ??
    null
  );
}

/** The cache entry of a runtime whose core script was just downloaded. */
export function createRuntimeMetadata(params: {
  manifest: MobileContentScriptManifest;
  source: string;
  checkedAt: number;
}): MobileContentScriptCacheMetadata {
  const { manifest, source, checkedAt } = params;
  const firstStage = getFirstStageManifest(manifest);
  return {
    version: manifest.version,
    scriptUrl: firstStage.scriptUrl,
    protocolVersion: manifest.protocolVersion,
    minAppVersion: manifest.minAppVersion,
    sha256: firstStage.sha256,
    source,
    fetchedAt: checkedAt,
    lastCheckedAt: checkedAt,
    drawer: manifest.stages
      ? {
          scriptUrl: manifest.stages.drawer.scriptUrl,
          sha256: manifest.stages.drawer.sha256,
          entryDeps: manifest.stages.drawer.entryDeps,
          chunks: manifest.stages.drawer.chunks,
        }
      : undefined,
  };
}

/** The cache entry of the development script, which has no manifest. */
export function createDirectRuntimeMetadata(params: {
  scriptUrl: string;
  source: string;
  checkedAt: number;
}): MobileContentScriptCacheMetadata {
  const { scriptUrl, source, checkedAt } = params;
  return {
    version: `direct:${scriptUrl}`,
    scriptUrl,
    protocolVersion: MOBILE_CONTENT_SCRIPT_PROTOCOL_VERSION,
    source,
    fetchedAt: checkedAt,
    lastCheckedAt: checkedAt,
  };
}

/** Keeps an already downloaded drawer when the new entry has the same one. */
export function withCachedDrawer(
  next: MobileContentScriptCacheMetadata,
  current: MobileContentScriptCacheMetadata | null | undefined,
): MobileContentScriptCacheMetadata {
  const cachedDrawer = current?.drawer;
  const nextDrawer = next.drawer;
  return cachedDrawer &&
    nextDrawer &&
    current.version === next.version &&
    cachedDrawer.scriptUrl === nextDrawer.scriptUrl &&
    cachedDrawer.sha256 === nextDrawer.sha256
    ? { ...next, drawer: { ...cachedDrawer, ...nextDrawer } }
    : next;
}

/** Adds a downloaded drawer script to each entry of its runtime. */
export function withDrawerSource(
  envelope: MobileContentScriptCacheEnvelope,
  params: {
    version: string;
    drawer: MobileContentScriptStageCacheMetadata;
    source: string;
  },
): MobileContentScriptCacheEnvelope {
  const { version, drawer, source } = params;
  const updateDrawer = (
    runtime: MobileContentScriptCacheMetadata | null | undefined,
  ) =>
    runtime?.version === version &&
    runtime.drawer &&
    runtime.drawer.scriptUrl === drawer.scriptUrl &&
    runtime.drawer.sha256 === drawer.sha256
      ? { ...runtime, drawer: { ...runtime.drawer, source } }
      : runtime;
  const current = updateDrawer(envelope.current);
  const previous = updateDrawer(envelope.previous);
  if (current === envelope.current && previous === envelope.previous) {
    throw new Error("Mobile sidebar runtime changed during drawer download");
  }
  return { ...envelope, current, previous };
}

const APP_ACTIVE_REFRESH_INTERVAL_MS = 15 * 60 * 1000;

export function isFresh(
  lastCheckedAt: number | undefined,
  now: number,
): boolean {
  return (
    typeof lastCheckedAt === "number" &&
    now - lastCheckedAt < APP_ACTIVE_REFRESH_INTERVAL_MS
  );
}

/** The newest cached runtime that this app version can run from its stored source. */
export function findReadyMetadata(
  envelope: MobileContentScriptCacheEnvelope,
  appVersion: string,
): MobileContentScriptCacheMetadata | undefined {
  return [envelope.current, envelope.previous].find(
    (metadata): metadata is MobileContentScriptCacheMetadata =>
      metadata != null &&
      isCompatibleMetadata({ metadata, appVersion }) &&
      hasStoredSource(metadata),
  );
}

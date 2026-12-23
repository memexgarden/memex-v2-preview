import type { MobileContentScriptServiceInterface } from "../services/types";
import type { MobileContentScriptManifest } from "../types";
import { getNetworkDrawerTarget } from "./cache-metadata";
import { dropMemoryChunks, type DrawerChunkState } from "./drawer-chunks";
import { fetchCompatibleManifest, fetchScript } from "./runtime-download";
import { assertCompatibleUrl } from "./runtime-manifest";
import { getFirstStageManifest } from "./stage-manifest";

/** The runtime of a cache Logic without a disk, kept in memory. */
export interface NetworkRuntimeState {
  manifest: MobileContentScriptManifest | null;
  source: string | null;
  drawerSource: string | null;
}

export function createNetworkRuntimeState(): NetworkRuntimeState {
  return { manifest: null, source: null, drawerSource: null };
}

export function getNetworkRuntime(
  state: Pick<NetworkRuntimeState, "manifest" | "source">,
): { source: string; version: string } | null {
  return state.source && state.manifest
    ? { source: state.source, version: state.manifest.version }
    : null;
}

/**
 * Downloads the core script when the manifest has another version. Returns
 * the new version, or null when nothing changed.
 */
export async function refreshNetworkRuntime(deps: {
  service: MobileContentScriptServiceInterface;
  manifestUrl: string;
  appVersion: string;
  isProduction: boolean;
  state: NetworkRuntimeState;
  chunkState: Pick<DrawerChunkState, "memorySources">;
}): Promise<string | null> {
  const { state } = deps;
  assertCompatibleUrl({
    manifestUrl: deps.manifestUrl,
    isProduction: deps.isProduction,
  });
  const manifest = await fetchCompatibleManifest(deps);
  const firstStage = getFirstStageManifest(manifest);
  if (
    state.source &&
    state.manifest?.version === manifest.version &&
    getFirstStageManifest(state.manifest).scriptUrl === firstStage.scriptUrl
  ) {
    return null;
  }

  const source = await fetchScript({
    service: deps.service,
    stage: firstStage,
  });
  state.manifest = manifest;
  state.source = source;
  state.drawerSource = null;
  dropMemoryChunks(deps.chunkState, [manifest.version]);
  return manifest.version;
}

export async function ensureNetworkDrawerReady(
  deps: {
    service: MobileContentScriptServiceInterface;
    state: Pick<NetworkRuntimeState, "manifest" | "drawerSource">;
  },
  runtimeVersion: string | undefined,
): Promise<void> {
  const { service, state } = deps;
  const manifest = state.manifest;
  const { drawer } = getNetworkDrawerTarget(manifest, runtimeVersion);
  if (state.drawerSource) {
    return;
  }
  const source = await fetchScript({ service, stage: drawer });
  if (manifest !== state.manifest) {
    throw new Error("Mobile sidebar runtime changed during drawer download");
  }
  state.drawerSource = source;
}

export function getNetworkDrawerSource(
  state: Pick<NetworkRuntimeState, "manifest" | "drawerSource">,
  runtimeVersion: string | undefined,
): string | null {
  return !runtimeVersion || state.manifest?.version === runtimeVersion
    ? state.drawerSource
    : null;
}

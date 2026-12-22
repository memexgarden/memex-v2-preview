import type { HostEnvironment } from "@/features/ui-environment/host-environment";
import {
  buildHostEnvironmentConfigScript,
  buildMobileSavedUrlSignalScript,
  buildSidebarRuntimeDesktopLayoutConfigScript,
  buildSidebarRuntimeVersionConfigScript,
} from "./web-view-injected-scripts";

export const MOBILE_CONTENT_SCRIPT_RETRY_INTERVAL_MS = 5_000;

export const MOBILE_CONTENT_SCRIPT_INJECTION_STALL_MS = 10_000;

export const MOBILE_CONTENT_SCRIPT_DEV_REFRESH_INTERVAL_MS = 15_000;

/**
 * Hashes every character of the runtime source, which takes hundreds of
 * milliseconds on the JS thread for a multi-megabyte source: call it once
 * when the source is set, never from render or a getter.
 */
export const getMobileContentScriptSourceKey = (
  source: string | null | undefined,
): string => {
  if (!source) {
    return "none";
  }

  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return `${source.length}:${(hash >>> 0).toString(36)}`;
};

export const buildMobileContentScriptInjectionScript = (params: {
  mobileContentScriptSource: string;
  runtimeVersion?: string;
  cleanupExisting?: boolean;
  savedUrl?: string;
  hostEnvironment?: HostEnvironment;
  forceDesktopSidebarLayout?: boolean;
}): string => `(() => {
  void (async () => {
${buildHostEnvironmentConfigScript(params.hostEnvironment)}
${buildSidebarRuntimeDesktopLayoutConfigScript(params.forceDesktopSidebarLayout)}
  const requestedRuntimeVersion = ${JSON.stringify(params.runtimeVersion ?? null)};
  const shouldRestartForRuntimeVersion =
    requestedRuntimeVersion != null &&
    globalThis.__memexSidebarRuntimeMounted === true &&
    globalThis.__memexSidebarRuntimeMountedVersion !== requestedRuntimeVersion;
  if (shouldRestartForRuntimeVersion) {
    try {
      if (typeof globalThis.__memex_cleanup === 'function') {
        await globalThis.__memex_cleanup();
      }
    } catch {
    }
    window.location.reload();
    return;
  }
  ${
    params.cleanupExisting
      ? `try {
    if (typeof globalThis.__memex_cleanup === 'function') {
      await globalThis.__memex_cleanup();
    }
  } catch {
  }`
      : ""
  }
  ${
    params.savedUrl
      ? `try {
${buildMobileSavedUrlSignalScript(params.savedUrl)}
  } catch {
  }`
      : ""
  }
  try {
${buildSidebarRuntimeVersionConfigScript(params.runtimeVersion, undefined, params.savedUrl)}
${params.mobileContentScriptSource}
  } catch {
  }
  })();
})();
true;`;

/**
 * Injects drawer chunks if the page has a registry. If both runtime versions
 * are known, they must match. The script runs before the registry looks up the
 * request ID, so another page with the same runtime version can get the chunks.
 */
export const buildMobileSidebarChunksInjectionScript = (params: {
  chunksSource: string;
  requestId: string;
  runtimeVersion?: string;
}): string => `(() => {
  const registry = globalThis.__memexSidebarChunks;
  if (!registry) {
    return;
  }
  const requestedRuntimeVersion = ${JSON.stringify(params.runtimeVersion ?? null)};
  if (
    requestedRuntimeVersion != null &&
    registry.runtimeVersion != null &&
    registry.runtimeVersion !== requestedRuntimeVersion
  ) {
    return;
  }
  const requestId = ${JSON.stringify(params.requestId)};
  try {
${params.chunksSource}
  } catch (error) {
    registry.failRequest(requestId, error instanceof Error ? error.message : String(error));
    return;
  }
  registry.completeRequest(requestId);
})();
true;`;

/** Tells the page's chunk registry that the app could not load its chunks. */
export const buildMobileSidebarChunksFailureScript = (params: {
  requestId: string;
  message: string;
}): string => `(() => {
  try {
    globalThis.__memexSidebarChunks?.failRequest(${JSON.stringify(params.requestId)}, ${JSON.stringify(params.message)});
  } catch {
  }
})();
true;`;

export const buildMobileSavedUrlInjectionScript = (
  savedUrl: string,
): string => `(() => {
  try {
${buildMobileSavedUrlSignalScript(savedUrl)}
  } catch {
  }
})();
true;`;

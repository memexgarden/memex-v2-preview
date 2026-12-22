import type {
  MobileContentScriptCacheMetadata,
  MobileContentScriptManifest,
} from "../types";
import { isNonEmptyString, parseStages } from "./stage-manifest";

// 3: the page helper, which needs this app's sidebar view and relay. The
// session-holding runtimes of protocols 1 and 2 are no longer accepted.
export const MOBILE_CONTENT_SCRIPT_PROTOCOL_VERSION = 3;
const SUPPORTED_PROTOCOL_VERSIONS: readonly number[] = [3];

export function parseManifest(
  value: unknown,
): MobileContentScriptManifest | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const candidate = value as Record<string, unknown>;
  const stages = parseStages(candidate.stages);
  // A staged runtime (the sidebar) lists only its stages; the other
  // runtimes have one top-level script.
  if (
    typeof candidate.enabled !== "boolean" ||
    typeof candidate.protocolVersion !== "number" ||
    !isNonEmptyString(candidate.version) ||
    (!stages && !isNonEmptyString(candidate.scriptUrl))
  ) {
    return null;
  }

  return {
    enabled: candidate.enabled,
    protocolVersion: candidate.protocolVersion,
    version: candidate.version,
    scriptUrl: isNonEmptyString(candidate.scriptUrl)
      ? candidate.scriptUrl
      : undefined,
    sha256: isNonEmptyString(candidate.sha256) ? candidate.sha256 : undefined,
    stages,
    minAppVersion: isNonEmptyString(candidate.minAppVersion)
      ? candidate.minAppVersion
      : undefined,
    createdAt: isNonEmptyString(candidate.createdAt)
      ? candidate.createdAt
      : undefined,
  };
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.split(/[.-]/).map((part) => Number(part) || 0);
  const rightParts = right.split(/[.-]/).map((part) => Number(part) || 0);
  const length = Math.max(leftParts.length, rightParts.length);

  for (let index = 0; index < length; index += 1) {
    const diff = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

function isAppVersionCompatible(params: {
  appVersion: string;
  minAppVersion?: string;
}): boolean {
  if (!params.minAppVersion) {
    return true;
  }
  return compareVersions(params.appVersion, params.minAppVersion) >= 0;
}

export function assertCompatibleUrl(params: {
  manifestUrl: string;
  scriptUrl?: string;
  isProduction: boolean;
}): void {
  const manifest = new URL(params.manifestUrl);
  if (params.isProduction && manifest.protocol !== "https:") {
    throw new Error("Mobile sidebar manifest URL must use HTTPS");
  }
  if (!params.scriptUrl) {
    return;
  }

  const script = new URL(params.scriptUrl);
  if (script.origin !== manifest.origin) {
    throw new Error("Mobile sidebar script URL must match manifest origin");
  }
  if (params.isProduction && script.protocol !== "https:") {
    throw new Error("Mobile sidebar script URL must use HTTPS");
  }
}

export function validateManifestCompatibility(params: {
  manifest: MobileContentScriptManifest;
  manifestUrl: string;
  appVersion: string;
  isProduction: boolean;
}): void {
  if (!params.manifest.enabled) {
    throw new Error("Mobile sidebar bundle is disabled");
  }
  if (!SUPPORTED_PROTOCOL_VERSIONS.includes(params.manifest.protocolVersion)) {
    throw new Error("Mobile sidebar protocol version is incompatible");
  }
  if (
    !isAppVersionCompatible({
      appVersion: params.appVersion,
      minAppVersion: params.manifest.minAppVersion,
    })
  ) {
    throw new Error("Mobile sidebar bundle requires a newer app");
  }

  for (const scriptUrl of [
    params.manifest.scriptUrl,
    params.manifest.stages?.core.scriptUrl,
    params.manifest.stages?.drawer.scriptUrl,
    ...Object.values(params.manifest.stages?.drawer.chunks ?? {}).map(
      (chunk) => chunk.scriptUrl,
    ),
  ]) {
    assertCompatibleUrl({
      manifestUrl: params.manifestUrl,
      scriptUrl,
      isProduction: params.isProduction,
    });
  }
}

/** Whether this app can run a cached runtime. */
export function isCompatibleMetadata(params: {
  metadata: MobileContentScriptCacheMetadata;
  appVersion: string;
}): boolean {
  return (
    SUPPORTED_PROTOCOL_VERSIONS.includes(params.metadata.protocolVersion) &&
    isAppVersionCompatible({
      appVersion: params.appVersion,
      minAppVersion: params.metadata.minAppVersion,
    })
  );
}

export function getDirectRuntimeScriptUrl(manifestUrl: string): string | null {
  try {
    const parsed = new URL(manifestUrl);
    if (parsed.pathname === "/save-url-runtime/manifest.json") {
      parsed.pathname = "/save-url-runtime.js";
      parsed.search = "";
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

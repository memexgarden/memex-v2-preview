import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/runtime-config-global";
import type { GlobalWithMemexWebRuntimeConfig } from "@app/common/features/self-hosting/runtime-config";
import { resolveMemexPublicEndpoints } from "@app/common/features/self-hosting/endpoints";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";

function getRuntimeControlledOrigins(): Set<string> {
  const config = (globalThis as GlobalWithMemexWebRuntimeConfig)[
    MEMEX_RUNTIME_CONFIG_GLOBAL
  ];
  const origins = new Set<string>([
    resolveMemexPublicEndpoints(HOSTED_MEMEX_PUBLIC_ORIGIN).publicOrigin,
  ]);
  for (const value of [
    config?.publicOrigin,
    config?.imagesUrl,
    config?.mediaUrl,
    config?.functionsUrl,
  ]) {
    if (!value) continue;
    try {
      origins.add(new URL(value).origin);
    } catch {
      // Runtime config is validated at its source.
    }
  }
  return origins;
}

function isLocalPublicImageUrl(url: URL): boolean {
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    isPrivateOrLocalHostname(url.hostname) &&
    url.pathname.startsWith("/api/v1/functions/public-image/")
  );
}

function isDirectStorageObjectUrl(url: URL): boolean {
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    (url.pathname.startsWith("/api/v1/storage/object/public/") ||
      url.pathname.startsWith("/api/v1/storage/object/images/"))
  );
}

function isExtensionAssetUrl(url: URL): boolean {
  return url.protocol === "chrome-extension:";
}

function isSameOriginUiAssetUrl(url: URL): boolean {
  try {
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      globalThis.location?.origin === url.origin
    );
  } catch {
    return false;
  }
}

function parseIpv4Address(hostname: string): number[] | null {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    return null;
  }

  const parts = hostname.split(".").map((part) => Number(part));
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }

  return parts;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const normalizedHostname = hostname.trim().toLowerCase();
  if (
    normalizedHostname === "localhost" ||
    normalizedHostname === "0.0.0.0" ||
    normalizedHostname === "127.0.0.1" ||
    normalizedHostname === "::1" ||
    normalizedHostname.endsWith(".local")
  ) {
    return true;
  }

  const ipv4 = parseIpv4Address(normalizedHostname);
  if (!ipv4) {
    return (
      normalizedHostname.startsWith("fe80:") ||
      normalizedHostname.startsWith("fc") ||
      normalizedHostname.startsWith("fd")
    );
  }

  const [first, second] = ipv4;
  return (
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

export function isDirectUiSafeImageUrl(url: string): boolean {
  return url.startsWith("data:") || url.startsWith("blob:");
}

function isControlledAssetImageUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (isLocalPublicImageUrl(parsed) || isDirectStorageObjectUrl(parsed)) {
    return true;
  }

  if (getRuntimeControlledOrigins().has(parsed.origin)) {
    return true;
  }

  return false;
}

export function isBackgroundFetchableImageUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (
    isExtensionAssetUrl(parsed) ||
    isSameOriginUiAssetUrl(parsed) ||
    isControlledAssetImageUrl(url)
  ) {
    return true;
  }

  return (
    (parsed.protocol === "https:" || parsed.protocol === "http:") &&
    !isPrivateOrLocalHostname(parsed.hostname)
  );
}

import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * The part of the server configuration that the viewer proxy reads. It is a
 * type of its own, because the Vite configuration of the client uses the proxy.
 */
export interface ViewerProxyConfig {
  discovery: { publicOrigin: string };
  allowedCorsOrigins: readonly string[];
  allowedExtensionOrigins: readonly string[];
  viewerProxyClearSiteData: boolean;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "host.docker.internal",
  "gateway.docker.internal",
  "metadata.google.internal",
]);

export class ViewerProxyError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export type ViewerProxyOriginConfig = {
  discovery: ViewerProxyConfig["discovery"];
};

// One list per family: a BlockList also matches IPv4 addresses against its
// IPv4-mapped IPv6 rule (::ffff:0:0/96), which would block every IPv4 host.
const blockedIpv4Addresses = new BlockList();
const blockedIpv6Addresses = new BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blockedIpv4Addresses.addSubnet(network, prefix, "ipv4");
}

for (const [network, prefix] of [
  ["::", 96],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blockedIpv6Addresses.addSubnet(network, prefix, "ipv6");
}

export function normalizeHostname(value: string): string {
  return value
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
}

function getBlockedRuntimeHostnames(
  config: ViewerProxyOriginConfig,
): Set<string> {
  const hostnames = new Set(BLOCKED_HOSTNAMES);
  hostnames.add(
    normalizeHostname(new URL(config.discovery.publicOrigin).hostname),
  );
  return hostnames;
}

function isBlockedHostname(
  hostname: string,
  config: ViewerProxyOriginConfig,
): boolean {
  const normalized = normalizeHostname(hostname);
  return (
    !normalized ||
    getBlockedRuntimeHostnames(config).has(normalized) ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal")
  );
}

function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    return blockedIpv4Addresses.check(address, "ipv4");
  }
  if (family === 6) {
    return blockedIpv6Addresses.check(address, "ipv6");
  }
  return true;
}

export function parseViewerProxyUrl(params: {
  rawUrl: string;
  config: ViewerProxyOriginConfig;
  baseUrl?: string;
}): URL {
  const normalized = params.rawUrl.trim();
  if (!normalized) {
    throw new ViewerProxyError(400, 'Missing "url" query parameter');
  }

  let parsed: URL;
  try {
    parsed = params.baseUrl
      ? new URL(normalized, params.baseUrl)
      : new URL(normalized);
  } catch {
    throw new ViewerProxyError(400, "Invalid viewer proxy URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ViewerProxyError(400, "Blocked viewer proxy URL");
  }
  if (parsed.username || parsed.password) {
    throw new ViewerProxyError(
      400,
      "Viewer proxy URL cannot contain credentials",
    );
  }
  if (isBlockedHostname(parsed.hostname, params.config)) {
    throw new ViewerProxyError(400, "Blocked viewer proxy URL");
  }

  const literalAddress = normalizeHostname(parsed.hostname);
  if (isIP(literalAddress) && isBlockedAddress(literalAddress)) {
    throw new ViewerProxyError(400, "Blocked viewer proxy URL");
  }

  return parsed;
}

export async function resolvePublicAddresses(
  url: URL,
): Promise<LookupAddress[]> {
  const hostname = normalizeHostname(url.hostname);
  const literalFamily = isIP(hostname);
  let addresses: LookupAddress[];
  try {
    addresses = literalFamily
      ? [{ address: hostname, family: literalFamily }]
      : await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new ViewerProxyError(
      502,
      "Viewer proxy hostname could not be resolved",
    );
  }

  if (addresses.length === 0) {
    throw new ViewerProxyError(502, "Viewer proxy hostname did not resolve");
  }
  if (addresses.some(({ address }) => isBlockedAddress(address))) {
    throw new ViewerProxyError(400, "Blocked viewer proxy URL resolution");
  }

  return addresses;
}

// Require the same normalized hostname, ignoring a leading www.
export function isSameSiteViewerUrl(url: URL, siteUrl: URL): boolean {
  const normalizeSite = (hostname: string) =>
    normalizeHostname(hostname).replace(/^www\./, "");
  return normalizeSite(url.hostname) === normalizeSite(siteUrl.hostname);
}

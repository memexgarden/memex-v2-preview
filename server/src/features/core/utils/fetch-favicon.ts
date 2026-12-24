import { Effect, Fiber } from "effect";
import type { FaviconDiscoveryServiceInterface } from "@app/common/features/favicons/services/types";
import { readEffect } from "./read-effect";

export interface FaviconFetchResult {
  errorType: "not-found" | "cors-error" | null;
  favicon_url: string | null;
  faviconData: string | null;
}

const NOT_FOUND: FaviconFetchResult = {
  errorType: "not-found",
  favicon_url: null,
  faviconData: null,
};

interface FaviconLookup {
  /** Favicon URLs come from fetched pages, so its fetch must vet destinations. */
  discovery: FaviconDiscoveryServiceInterface;
  domain: string;
}

/** The longest wait for DuckDuckGo when the caller sets no time limit. */
const FALLBACK_TIMEOUT_MS = 3_000;

export function inferMimeTypeFromUrl(
  url: string | undefined,
): string | undefined {
  if (!url) {
    return undefined;
  }
  const lower = url.split(/[?#]/, 1)[0].toLowerCase();
  if (lower.endsWith(".ico")) return "image/x-icon";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/png";
}

function hasKnownImageFileExtension(url: string): boolean {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return /\.(ico|svg|png|jpe?g|gif|webp)$/.test(pathname);
  } catch {
    return /\.(ico|svg|png|jpe?g|gif|webp)(?:[?#]|$)/i.test(url);
  }
}

/**
 * Looks at the page, its manifest and the usual paths at the same time, and
 * gives the first of these, in this order, that has an icon. DuckDuckGo comes
 * last. A lookup that fails has no icon.
 */
export function fetchFaviconExhaustive(
  params: FaviconLookup & {
    /** After this time, only the lookups that are done count. */
    timeoutMs?: number;
  },
): Effect.Effect<FaviconFetchResult> {
  const { discovery, domain, timeoutMs = Infinity } = params;
  return Effect.gen(function* () {
    // Validate domain to prevent SSRF
    if (!validateDomain(domain)) {
      console.warn(`Rejected potentially unsafe domain: ${domain}`);
      return NOT_FOUND;
    }

    const startedAt = Date.now();
    const lookUp = (
      lookup: Effect.Effect<FaviconFetchResult | null, unknown>,
    ) =>
      lookup.pipe(
        Effect.timeout(Math.max(0, startedAt + timeoutMs - Date.now())),
        Effect.catch(() => Effect.succeed(null)),
      );

    const lookups = yield* Effect.forEach(
      [
        extractFaviconFromHTML({ discovery, domain }),
        extractFromManifest({ discovery, domain }),
        tryExpandedCommonLocations({ discovery, domain }),
      ],
      (lookup) => Effect.forkChild(lookUp(lookup)),
    );
    for (const lookup of lookups) {
      const result = yield* Fiber.join(lookup);
      if (result) {
        yield* Fiber.interruptAll(lookups);
        return result;
      }
    }

    if (Date.now() - startedAt >= timeoutMs) {
      return NOT_FOUND;
    }
    return (
      (yield* lookUp(
        externalFallback({
          discovery,
          domain,
          limited: Number.isFinite(timeoutMs),
        }),
      )) ?? NOT_FOUND
    );
  });
}

function fetchIcon(params: {
  discovery: FaviconDiscoveryServiceInterface;
  url: string;
}): Effect.Effect<FaviconFetchResult | null, unknown> {
  return Effect.map(fetchFaviconData(params), (faviconData) =>
    faviconData
      ? { errorType: null, favicon_url: params.url, faviconData }
      : null,
  );
}

function externalFallback(
  params: FaviconLookup & { limited: boolean },
): Effect.Effect<FaviconFetchResult | null, unknown> {
  const { discovery, domain, limited } = params;
  return Effect.gen(function* () {
    const ddgoUrl = `https://duckduckgo.com/i.js?q=${encodeURIComponent(domain)}&o=json`;
    const iconUrl = yield* readEffect((signal) =>
      discovery.fetchDuckDuckGoIconUrl(
        ddgoUrl,
        limited
          ? signal
          : AbortSignal.any([signal, AbortSignal.timeout(FALLBACK_TIMEOUT_MS)]),
      ),
    );
    return iconUrl && validateUrl(iconUrl)
      ? yield* fetchIcon({ discovery, url: iconUrl })
      : null;
  });
}

function extractFaviconFromHTML(
  params: FaviconLookup,
): Effect.Effect<FaviconFetchResult | null, unknown> {
  const { discovery, domain } = params;
  return Effect.gen(function* () {
    const html = yield* readEffect((signal) =>
      discovery.fetchPageHtml(`https://${domain}`, signal),
    );
    if (!html) return null;
    for (const url of findPageIconUrls(html, domain)) {
      const icon = yield* fetchIcon({ discovery, url });
      if (icon) return icon;
    }
    return null;
  });
}

/** The icon links of a page: the plain icon first, then the touch icon. */
function findPageIconUrls(html: string, domain: string): string[] {
  let iconHref: string | undefined;
  let touchIconHref: string | undefined;
  for (const [, attributes] of html.matchAll(
    /<link\s+((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi,
  )) {
    let rel: string | undefined;
    let href: string | undefined;
    for (const [
      ,
      name,
      doubleQuoted,
      singleQuoted,
      unquoted,
    ] of attributes.matchAll(
      /(?:^|\s)([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g,
    )) {
      const value = doubleQuoted ?? singleQuoted ?? unquoted;
      if (name.toLowerCase() === "rel") rel ??= value;
      if (name.toLowerCase() === "href") href ??= value;
    }
    if (!href) continue;
    switch (rel?.toLowerCase()) {
      case "icon":
      case "shortcut icon":
        iconHref ??= href;
        break;
      case "apple-touch-icon":
        touchIconHref ??= href;
        break;
    }
  }

  return [iconHref, touchIconHref].flatMap((href) => {
    if (!href) return [];
    const base = `https://${domain}`;
    if (!URL.canParse(href, base)) return [];
    const url = new URL(href, base).href;
    return validateUrl(url) ? [url] : [];
  });
}

function extractFromManifest(
  params: FaviconLookup,
): Effect.Effect<FaviconFetchResult | null, unknown> {
  const { discovery, domain } = params;
  return Effect.gen(function* () {
    const manifest = yield* readEffect((signal) =>
      discovery.fetchManifest(`https://${domain}/manifest.json`, signal),
    );
    // Any site can write this file, so the fields can have other types.
    const icons: unknown = manifest?.icons;
    if (!Array.isArray(icons)) return null;
    for (const icon of icons) {
      const src: unknown = icon?.src;
      if (!src || typeof src !== "string") continue;
      const url = src.startsWith("http")
        ? src
        : `https://${domain}${src.startsWith("/") ? "" : "/"}${src}`;
      if (!validateUrl(url)) continue;
      const found = yield* fetchIcon({ discovery, url });
      if (found) return found;
    }
    return null;
  });
}

function tryExpandedCommonLocations(
  params: FaviconLookup,
): Effect.Effect<FaviconFetchResult | null, unknown> {
  const { discovery, domain } = params;
  const variants = [domain, `www.${domain}`];
  const paths = [
    "/favicon.ico",
    "/favicon.png",
    "/favicon.svg",
    "/apple-touch-icon.png",
    "/apple-touch-icon.svg",
    "/icon.png",
    "/icon.svg",
    "/images/favicon.ico",
    "/static/favicon.ico",
    "/assets/icon.png",
  ];

  const allUrls = variants.flatMap((v) => paths.map((p) => `https://${v}${p}`));

  return Effect.gen(function* () {
    for (const url of allUrls) {
      if (yield* verifyFaviconUrl({ discovery, url })) {
        return yield* fetchIcon({ discovery, url });
      }
    }
    return null;
  });
}

export function fetchFaviconData(params: {
  discovery: FaviconDiscoveryServiceInterface;
  url: string;
  logFailures?: boolean;
}): Effect.Effect<string | null, unknown> {
  const { discovery, url, logFailures } = params;
  return Effect.gen(function* () {
    // Validate URL to prevent SSRF
    if (!validateUrl(url)) {
      console.warn(`Rejected potentially unsafe URL: ${url}`);
      return null;
    }
    const data = yield* readEffect((signal) =>
      discovery.fetchFaviconData(url, {
        signal,
        acceptKnownImageExtension: hasKnownImageFileExtension(url),
        logFailures,
      }),
    );
    return data ? validateImageData(data) : null;
  });
}

/**
 * Validates a domain string to prevent SSRF attacks
 */
function validateDomain(domain: string): boolean {
  if (!domain || typeof domain !== "string") {
    return false;
  }

  const trimmed = domain.trim().toLowerCase();

  if (trimmed.length === 0) {
    return false;
  }

  if (isLocalhost(trimmed)) {
    return false;
  }

  if (isInternalService(trimmed)) {
    return false;
  }

  const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
  if (ipv4Regex.test(trimmed)) {
    // Reject all IP addresses (even public ones) to force domain resolution
    // This prevents SSRF via IP addresses
    return false;
  }

  // Check for IPv6 (simplified check)
  if (trimmed.includes(":") || trimmed.startsWith("[")) {
    return false;
  }

  // Basic domain format validation
  // Must contain at least one dot (for TLD)
  if (!trimmed.includes(".")) {
    return false;
  }

  // Reject domains that look like IP addresses with port
  if (trimmed.includes(":") && /^\d/.test(trimmed)) {
    return false;
  }

  const validDomainRegex =
    /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/i;
  if (!validDomainRegex.test(trimmed)) {
    return false;
  }

  return true;
}

/**
 * Validates a URL to prevent SSRF attacks
 */
function validateUrl(url: string): boolean {
  if (!url || typeof url !== "string") {
    return false;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return false;
  }

  if (parsedUrl.protocol !== "https:") {
    return false;
  }

  const hostname = parsedUrl.hostname;

  if (isLocalhost(hostname)) {
    return false;
  }

  if (isInternalService(hostname)) {
    return false;
  }

  const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
  if (ipv4Regex.test(hostname)) {
    if (isPrivateIP(hostname)) {
      return false;
    }
    // Reject all IP addresses to force domain resolution
    return false;
  }

  // Check for IPv6
  if (hostname.includes(":") || hostname.startsWith("[")) {
    return false;
  }

  if (!validateDomain(hostname)) {
    return false;
  }

  if (parsedUrl.port && parsedUrl.port !== "443") {
    return false;
  }

  return true;
}

function verifyFaviconUrl(params: {
  discovery: FaviconDiscoveryServiceInterface;
  url: string;
}): Effect.Effect<boolean, unknown> {
  const { discovery, url } = params;
  return Effect.suspend(() => {
    // Validate URL to prevent SSRF
    if (!validateUrl(url)) {
      console.warn(`Rejected potentially unsafe URL: ${url}`);
      return Effect.succeed(false);
    }
    return readEffect((signal) => discovery.verifyFaviconUrl(url, signal));
  });
}

function validateImageData(base64: string): string | null {
  try {
    const bytes = base64ToBytes(base64);
    if (bytes.length < 4) return null;

    const signature = bytes.slice(0, 12); // Check first 12 bytes for common formats

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      signature[0] === 0x89 &&
      signature[1] === 0x50 &&
      signature[2] === 0x4e &&
      signature[3] === 0x47
    ) {
      return base64;
    }
    // ICO: 00 00 01 00
    if (
      signature[0] === 0x00 &&
      signature[1] === 0x00 &&
      signature[2] === 0x01 &&
      signature[3] === 0x00
    ) {
      return base64;
    }
    // JPEG: FF D8 FF
    if (
      signature[0] === 0xff &&
      signature[1] === 0xd8 &&
      signature[2] === 0xff
    ) {
      return base64;
    }
    // GIF: 47 49 46 38 (GIF8)
    if (
      signature[0] === 0x47 &&
      signature[1] === 0x49 &&
      signature[2] === 0x46 &&
      signature[3] === 0x38
    ) {
      return base64;
    }
    // WebP: 52 49 46 46 ?? ?? ?? ?? 57 45 42 50 (RIFF ... WEBP)
    if (
      signature[0] === 0x52 &&
      signature[1] === 0x49 &&
      signature[2] === 0x46 &&
      signature[3] === 0x46 &&
      signature[8] === 0x57 &&
      signature[9] === 0x45 &&
      signature[10] === 0x42 &&
      signature[11] === 0x50
    ) {
      return base64;
    }
    // TextDecoder strips a UTF-8 byte order mark.
    const svg = new TextDecoder().decode(bytes);
    if (/^\s*(?:<\?xml\s+[^]*?\?>\s*)?<svg(?=[\s/>])/i.test(svg)) {
      return base64;
    }

    return null;
  } catch {
    return null;
  }
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isLocalhost(domain: string): boolean {
  const lower = domain.toLowerCase().trim();
  return (
    lower === "localhost" ||
    lower === "local" ||
    lower.startsWith("localhost.") ||
    lower.endsWith(".localhost") ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]"
  );
}

function isInternalService(domain: string): boolean {
  const lower = domain.toLowerCase().trim();

  // Cloud metadata endpoints
  if (
    lower === "metadata.google.internal" ||
    lower === "metadata" ||
    lower.startsWith("metadata.") ||
    lower.includes("metadata.google")
  ) {
    return true;
  }

  // AWS metadata endpoints
  if (lower === "169.254.169.254" || lower.includes("amazonaws")) {
    return true;
  }

  // Azure metadata endpoints
  if (lower.includes("azure") && lower.includes("metadata")) {
    return true;
  }

  // GCP metadata endpoints
  if (lower.includes("gcp") && lower.includes("metadata")) {
    return true;
  }

  return false;
}

function isPrivateIP(ip: string): boolean {
  const parts = ip.split(".").map(Number);

  if (parts.length !== 4) {
    return false;
  }

  // Check for invalid parts
  if (parts.some((part) => isNaN(part) || part < 0 || part > 255)) {
    return false;
  }

  // 127.0.0.0/8 - Loopback
  if (parts[0] === 127) {
    return true;
  }

  // 10.0.0.0/8 - Private network
  if (parts[0] === 10) {
    return true;
  }

  // 172.16.0.0/12 - Private network
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) {
    return true;
  }

  // 192.168.0.0/16 - Private network
  if (parts[0] === 192 && parts[1] === 168) {
    return true;
  }

  // 169.254.0.0/16 - Link-local
  if (parts[0] === 169 && parts[1] === 254) {
    return true;
  }

  // 0.0.0.0/8 - "This network"
  if (parts[0] === 0) {
    return true;
  }

  return false;
}

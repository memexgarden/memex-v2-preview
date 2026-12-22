import { parseHTML } from "linkedom";
import type { SelfHostedServerConfig } from "./config";
import { parseViewerProxyUrl } from "./viewer-proxy-targets";

export const VIEWER_PROXY_PATH = "/api/proxy";

const VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL = "__memexViewerContentBridgeConfig";
const VIEWER_CONTENT_RUNTIME_PATH = "/viewer-content-runtime.js";
const VIEWER_SOURCE_URL_META_NAME = "memex-source-url";
const URL_ATTRIBUTES_BY_TAG: Record<string, string[]> = {
  a: ["href"],
  area: ["href"],
  audio: ["src"],
  embed: ["src"],
  form: ["action"],
  iframe: ["src"],
  img: ["src", "longdesc"],
  input: ["src", "formaction"],
  link: ["href"],
  object: ["data"],
  script: ["src"],
  source: ["src"],
  track: ["src"],
  video: ["src", "poster"],
};

const SRCSET_ATTRIBUTES_BY_TAG: Record<string, string[]> = {
  img: ["srcset"],
  source: ["srcset"],
};

const STYLE_URL_PATTERN = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const STYLE_IMPORT_PATTERN =
  /@import\s+(?:url\(\s*)?(?:(['"])([^'")]+)\1|([^'"\s)]+))\s*\)?/gi;

export function normalizeOrigin(value: string): string {
  return value.replace(/\/$/, "");
}

function isRewritableUrl(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    normalized.length > 0 &&
    !normalized.startsWith("#") &&
    !normalized.startsWith("about:") &&
    !normalized.startsWith("blob:") &&
    !normalized.startsWith("data:") &&
    !normalized.startsWith("javascript:") &&
    !normalized.startsWith("mailto:") &&
    !normalized.startsWith("tel:")
  );
}

function buildProxyUrl(params: {
  requestUrl: URL;
  targetUrl: string;
  baseUrl: string;
  config: SelfHostedServerConfig;
}): string {
  if (!isRewritableUrl(params.targetUrl)) {
    return params.targetUrl;
  }

  let targetUrl: URL;
  try {
    targetUrl = parseViewerProxyUrl({
      rawUrl: params.targetUrl,
      config: params.config,
      baseUrl: params.baseUrl,
    });
  } catch {
    return params.targetUrl;
  }

  const proxyUrl = new URL(VIEWER_PROXY_PATH, params.requestUrl.origin);
  proxyUrl.searchParams.set("url", targetUrl.toString());
  const frameId =
    params.requestUrl.searchParams.get("frameId") ??
    params.requestUrl.searchParams.get("bridgeId");
  if (frameId) {
    proxyUrl.searchParams.set("frameId", frameId);
  }
  const parentOrigin = params.requestUrl.searchParams.get("parentOrigin");
  if (parentOrigin) {
    proxyUrl.searchParams.set("parentOrigin", parentOrigin);
  }
  return proxyUrl.toString();
}

export function rewriteStyleUrls(params: {
  value: string;
  requestUrl: URL;
  baseUrl: string;
  config: SelfHostedServerConfig;
}): string {
  return params.value
    .replace(STYLE_URL_PATTERN, (match, quote: string, rawUrl: string) => {
      const rewrittenUrl = buildProxyUrl({
        ...params,
        targetUrl: rawUrl,
      });
      return rewrittenUrl === rawUrl
        ? match
        : `url(${quote}${rewrittenUrl}${quote})`;
    })
    .replace(
      STYLE_IMPORT_PATTERN,
      (
        match,
        quote: string | undefined,
        quotedUrl: string | undefined,
        unquotedUrl: string | undefined,
      ) => {
        const rawUrl = quotedUrl ?? unquotedUrl;
        if (!rawUrl) return match;
        const rewrittenUrl = buildProxyUrl({
          ...params,
          targetUrl: rawUrl,
        });
        if (rewrittenUrl === rawUrl) return match;
        return quote
          ? `@import ${quote}${rewrittenUrl}${quote}`
          : `@import url(${rewrittenUrl})`;
      },
    );
}

function rewriteSrcset(params: {
  value: string;
  requestUrl: URL;
  baseUrl: string;
  config: SelfHostedServerConfig;
}): string {
  return params.value
    .split(",")
    .map((candidate) => {
      const trimmed = candidate.trim();
      if (!trimmed || trimmed.toLowerCase().startsWith("data:")) {
        return candidate;
      }
      const [rawUrl, ...descriptor] = trimmed.split(/\s+/);
      return [
        buildProxyUrl({ ...params, targetUrl: rawUrl }),
        ...descriptor,
      ].join(" ");
    })
    .join(", ");
}

function escapeScriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function getAllowedParentOrigins(
  config: SelfHostedServerConfig,
): Set<string> {
  return new Set([
    normalizeOrigin(config.discovery.publicOrigin),
    ...config.allowedCorsOrigins.map(normalizeOrigin),
    ...config.allowedExtensionOrigins.map(normalizeOrigin),
  ]);
}

function getTrustedParentOrigin(
  requestUrl: URL,
  config: SelfHostedServerConfig,
): string | null {
  const parentOrigin = requestUrl.searchParams.get("parentOrigin")?.trim();
  if (!parentOrigin) return null;

  try {
    const parsed = new URL(parentOrigin);
    const normalized = normalizeOrigin(
      parsed.protocol === "http:" || parsed.protocol === "https:"
        ? parsed.origin
        : `${parsed.protocol}//${parsed.host}`,
    );
    return getAllowedParentOrigins(config).has(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

function buildViewerContentRuntimeInjection(params: {
  requestUrl: URL;
  finalUrl: URL;
  config: SelfHostedServerConfig;
}): string {
  const parentOrigin = getTrustedParentOrigin(params.requestUrl, params.config);
  const runtimeUrl = new URL(
    VIEWER_CONTENT_RUNTIME_PATH,
    `${params.config.discovery.publicOrigin}/`,
  ).toString();
  const configJson = escapeScriptJson({
    frameId:
      params.requestUrl.searchParams.get("frameId") ??
      params.requestUrl.searchParams.get("bridgeId") ??
      "",
    parentOrigin,
    sourceUrl: params.finalUrl.toString(),
  });
  return [
    `<meta name="${VIEWER_SOURCE_URL_META_NAME}" content="${escapeHtmlAttribute(params.finalUrl.toString())}">`,
    `<script data-memex-viewer-content-config="">window.${VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL}=${configJson};</script>`,
    `<script data-memex-viewer-content-runtime="" src="${escapeHtmlAttribute(runtimeUrl)}" async></script>`,
  ].join("");
}

export function transformHtml(params: {
  html: string;
  requestUrl: URL;
  finalUrl: URL;
  config: SelfHostedServerConfig;
}): string {
  const { document } = parseHTML(params.html);
  const rewriteParams = {
    requestUrl: params.requestUrl,
    baseUrl: params.finalUrl.toString(),
    config: params.config,
  };

  for (const meta of Array.from(document.querySelectorAll("*"))) {
    if (meta.tagName.toLowerCase() !== "meta") continue;
    // linkedom keeps the source's attribute case; browsers lowercase it.
    const attributes = Array.from(meta.attributes) as Array<{
      name: string;
      value: string;
    }>;
    const attributeValue = (name: string) =>
      attributes
        .find((attribute) => attribute.name.toLowerCase() === name)
        ?.value.toLowerCase()
        .trim();
    if (
      attributeValue("http-equiv") === "content-security-policy" ||
      attributeValue("name") === VIEWER_SOURCE_URL_META_NAME
    ) {
      meta.remove();
    }
  }

  for (const element of Array.from(document.querySelectorAll("*"))) {
    const tagName = element.tagName.toLowerCase();
    if (tagName === "form") {
      element.setAttribute("method", "get");
    }
    for (const attribute of URL_ATTRIBUTES_BY_TAG[tagName] ?? []) {
      const value = element.getAttribute(attribute);
      if (value) {
        element.setAttribute(
          attribute,
          buildProxyUrl({ ...rewriteParams, targetUrl: value }),
        );
      }
    }
    for (const attribute of SRCSET_ATTRIBUTES_BY_TAG[tagName] ?? []) {
      const value = element.getAttribute(attribute);
      if (value) {
        element.setAttribute(
          attribute,
          rewriteSrcset({ ...rewriteParams, value }),
        );
      }
    }
    const style = element.getAttribute("style");
    if (style) {
      element.setAttribute(
        "style",
        rewriteStyleUrls({ ...rewriteParams, value: style }),
      );
    }
  }

  for (const style of Array.from(document.querySelectorAll("style"))) {
    style.textContent = rewriteStyleUrls({
      ...rewriteParams,
      value: style.textContent ?? "",
    });
  }

  const bridge = buildViewerContentRuntimeInjection(params);
  const injectionTarget = document.querySelector("head, body");
  if (injectionTarget) {
    injectionTarget.insertAdjacentHTML("beforeend", bridge);
    return document.toString();
  }
  return `${bridge}${document.toString()}`;
}

import { Effect } from "effect";
import type {
  ContentEntity,
  PageEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import { mapUserOwnedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import {
  getContentEntityUrl,
  getContentIdForUrl,
  detectContentType,
} from "@app/common/features/core/utils/content/content-entity-utils";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type {
  ViewerBackendResolveParams,
  ViewerDocumentResolution,
} from "../types";
import { getStaticDemoWebViewerHtml } from "./demo-pages";
import { buildTwitterViewerHtml } from "./twitter-document";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { appendMemexEndpointPath } from "@app/common/features/core/utils/public-endpoints";

export type WebViewerPageInteractions = Pick<
  PageInteractionsBackgroundRemoteInterface,
  "createPageFromData" | "saveContentEntity"
>;

type WebViewerSnapshotDocument = {
  mode: "snapshot";
  html: string | null;
};

type WebViewerPageMetadata = {
  title?: string;
  faviconUrl?: string;
  imageUrl?: string;
};

type WebViewerLiveProxyDocument = {
  mode: "live-proxy";
  sourceUrl: string;
  proxyFrameUrl: string;
  metadata?: WebViewerPageMetadata;
  fallbackHtml?: string | null;
};

export type WebViewerDocument =
  WebViewerSnapshotDocument | WebViewerLiveProxyDocument;

type PageLikeViewerEntity = Extract<
  ContentEntity,
  { type: "web" | "substack" | "claude" }
>;

function getWebViewerProxyBaseUrl(
  runtimeConfig: ImageUrlRuntimeConfig,
): string {
  return runtimeConfig.apiBaseUrl;
}

function buildLiveWebViewerProxyFrameUrl(
  sourceUrl: string,
  runtimeConfig: ImageUrlRuntimeConfig,
): string {
  const proxyUrl = new URL(
    appendMemexEndpointPath(getWebViewerProxyBaseUrl(runtimeConfig), "proxy"),
  );
  proxyUrl.searchParams.set("url", sourceUrl);
  return proxyUrl.toString();
}

async function buildUnsavedWebViewerEntity(params: {
  sourceUrl: string;
  userId: string;
  metadata?: WebViewerPageMetadata | null;
}): Promise<(PageEntity | SubstackPostEntity) & { unsaved: true }> {
  const now = Date.now();
  const externalId = getContentIdForUrl(params.sourceUrl);
  const contentType =
    detectContentType(params.sourceUrl) === "substack" ? "substack" : "web";

  return {
    id: await mapUserOwnedContentIdDeterministic({
      userId: params.userId,
      type: contentType,
      externalId,
    }),
    type: contentType,
    external_id: externalId,
    url: params.sourceUrl,
    normalized_url: normalizeUrl(params.sourceUrl),
    title:
      params.metadata?.title ?? getFallbackWebViewerTitle(params.sourceUrl),
    ...(params.metadata?.faviconUrl
      ? { favicon_url: params.metadata.faviconUrl }
      : {}),
    ...(params.metadata?.imageUrl
      ? { image_url: params.metadata.imageUrl }
      : {}),
    created_at: now,
    updated_at: now,
    unsaved: true,
  };
}

function getFallbackWebViewerTitle(sourceUrl: string): string {
  try {
    return new URL(sourceUrl).hostname.replace(/^www\./, "") || sourceUrl;
  } catch {
    return sourceUrl;
  }
}

function isPageLikeViewerEntity(
  entity: ContentEntity,
): entity is PageLikeViewerEntity {
  return (
    entity.type === "web" ||
    entity.type === "substack" ||
    entity.type === "chatgpt" ||
    entity.type === "claude"
  );
}

function ensureWebViewerEntity(
  entity: unknown,
): asserts entity is ContentEntity {
  if (
    !entity ||
    typeof entity !== "object" ||
    !isPageLikeViewerEntity(entity as ContentEntity)
  ) {
    throw new Error("Resolved unsupported entity in web viewer backend");
  }
}

function buildSnapshotDocument(html: string | null): WebViewerSnapshotDocument {
  return {
    mode: "snapshot",
    html,
  };
}

function buildLiveProxyDocument(params: {
  sourceUrl: string;
  runtimeConfig: ImageUrlRuntimeConfig;
  metadata?: WebViewerPageMetadata | null;
  fallbackHtml?: string | null;
}): WebViewerLiveProxyDocument {
  return {
    mode: "live-proxy",
    sourceUrl: params.sourceUrl,
    proxyFrameUrl: buildLiveWebViewerProxyFrameUrl(
      params.sourceUrl,
      params.runtimeConfig,
    ),
    ...(params.metadata ? { metadata: params.metadata } : {}),
    fallbackHtml: params.fallbackHtml,
  };
}

function normalizeMetadataText(
  value: string | null | undefined,
): string | undefined {
  const normalized = value?.replace(/\s+/g, " ").trim();
  return normalized || undefined;
}

function getFirstMetaContent(
  document: Document,
  selectors: string[],
): string | undefined {
  for (const selector of selectors) {
    const content = document
      .querySelector<HTMLMetaElement>(selector)
      ?.content?.trim();
    if (content) {
      return content;
    }
  }

  return undefined;
}

function resolveMetadataAssetUrl(params: {
  rawUrl: string;
  sourceUrl: string;
  runtimeConfig: ImageUrlRuntimeConfig;
}): string | undefined {
  const rawUrl = params.rawUrl.trim();
  if (!rawUrl) {
    return undefined;
  }

  if (rawUrl.startsWith("data:")) {
    return rawUrl;
  }

  try {
    const assetUrl = new URL(rawUrl, params.sourceUrl);
    const proxyBaseUrl = new URL(
      appendMemexEndpointPath(
        getWebViewerProxyBaseUrl(params.runtimeConfig),
        "proxy",
      ),
    );
    if (
      assetUrl.origin === proxyBaseUrl.origin &&
      assetUrl.pathname === "/proxy"
    ) {
      return assetUrl.toString();
    }

    if (assetUrl.protocol !== "http:" && assetUrl.protocol !== "https:") {
      return undefined;
    }

    return buildLiveWebViewerProxyFrameUrl(
      assetUrl.toString(),
      params.runtimeConfig,
    );
  } catch {
    return undefined;
  }
}

function resolveOriginalMetadataAssetUrl(params: {
  rawUrl: string;
  sourceUrl: string;
}): string | undefined {
  const rawUrl = params.rawUrl.trim();
  if (!rawUrl || rawUrl.startsWith("data:")) {
    return undefined;
  }

  try {
    const assetUrl = new URL(rawUrl, params.sourceUrl);
    if (assetUrl.protocol !== "http:" && assetUrl.protocol !== "https:") {
      return undefined;
    }

    return assetUrl.toString();
  } catch {
    return undefined;
  }
}

function extractLiveWebViewerMetadata(params: {
  html: string;
  sourceUrl: string;
  runtimeConfig: ImageUrlRuntimeConfig;
}): WebViewerPageMetadata | null {
  if (typeof DOMParser === "undefined") {
    return null;
  }

  const document = new DOMParser().parseFromString(params.html, "text/html");
  const title = normalizeMetadataText(
    getFirstMetaContent(document, [
      'meta[property="og:title"]',
      'meta[name="twitter:title"]',
    ]) ?? document.querySelector("title")?.textContent,
  );
  const faviconHref =
    document
      .querySelector<HTMLLinkElement>(
        'link[rel~="icon"][href], link[rel~="apple-touch-icon"][href]',
      )
      ?.getAttribute("href") ??
    document
      .querySelector<HTMLLinkElement>('link[rel="shortcut icon"][href]')
      ?.getAttribute("href");

  const faviconUrl = faviconHref
    ? resolveMetadataAssetUrl({
        rawUrl: faviconHref,
        sourceUrl: params.sourceUrl,
        runtimeConfig: params.runtimeConfig,
      })
    : undefined;
  const imageHref = getFirstMetaContent(document, [
    'meta[property="og:image"]',
    'meta[property="og:image:url"]',
    'meta[property="og:image:secure_url"]',
    'meta[name="twitter:image"]',
    'meta[name="twitter:image:src"]',
  ]);
  const imageUrl = imageHref
    ? resolveOriginalMetadataAssetUrl({
        rawUrl: imageHref,
        sourceUrl: params.sourceUrl,
      })
    : undefined;

  if (!title && !faviconUrl && !imageUrl) {
    return null;
  }

  return {
    ...(title ? { title } : {}),
    ...(faviconUrl ? { faviconUrl } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
}

type WebViewerDocumentResolution = ViewerDocumentResolution<
  ContentEntity,
  WebViewerDocument
>;

type WebViewerResolveParams =
  ViewerBackendResolveParams<WebViewerPageInteractions>;

function buildSavedWebViewerDocument(
  params: WebViewerResolveParams,
  contentEntity: ContentEntity,
): WebViewerDocumentResolution {
  const sourceUrl = getContentEntityUrl(
    contentEntity,
    params.runtimeConfig,
  )?.trim();
  if (!sourceUrl) {
    throw new Error("Saved viewer page is missing a source URL");
  }
  const staticDemoHtml = getStaticDemoWebViewerHtml({
    contentId: params.contentId,
    demoId: params.demoId,
    sourceUrl,
  });
  const savedHtml = isPageLikeViewerEntity(contentEntity)
    ? contentEntity.html?.trim() || null
    : null;
  const document =
    staticDemoHtml != null
      ? buildSnapshotDocument(staticDemoHtml)
      : contentEntity.type === "twitter"
        ? buildSnapshotDocument(
            buildTwitterViewerHtml({
              entity: contentEntity,
              sourceUrl,
            }),
          )
        : contentEntity.type === "chatgpt" || contentEntity.type === "claude"
          ? buildSnapshotDocument(savedHtml)
          : buildLiveProxyDocument({
              sourceUrl,
              runtimeConfig: params.runtimeConfig,
              fallbackHtml: savedHtml,
            });

  return {
    status: "resolved",
    resolvedDocument: {
      entity: contentEntity,
      sourceUrl,
      document,
    },
  };
}

function buildNewlySavedWebViewerDocument(
  params: WebViewerResolveParams,
  sourceUrl: string,
  entity: unknown,
): WebViewerDocumentResolution {
  ensureWebViewerEntity(entity);
  const savedSourceUrl = entity.url?.trim() || sourceUrl;
  const savedStaticDemoHtml = getStaticDemoWebViewerHtml({
    contentId: params.contentId,
    demoId: params.demoId,
    sourceUrl: savedSourceUrl,
  });

  return {
    status: "resolved",
    resolvedDocument: {
      entity,
      sourceUrl: savedSourceUrl,
      document:
        entity.type === "chatgpt" || entity.type === "claude"
          ? buildSnapshotDocument(
              savedStaticDemoHtml ?? entity.html?.trim() ?? null,
            )
          : isPageLikeViewerEntity(entity) && savedStaticDemoHtml == null
            ? buildLiveProxyDocument({
                sourceUrl: savedSourceUrl,
                runtimeConfig: params.runtimeConfig,
                fallbackHtml: entity.html?.trim() || null,
              })
            : buildSnapshotDocument(
                savedStaticDemoHtml ??
                  (isPageLikeViewerEntity(entity)
                    ? entity.html?.trim() || null
                    : null),
              ),
    },
  };
}

function resolveUnsavedWebViewerDocument(
  params: WebViewerResolveParams,
  sourceUrl: string,
  userId: string,
): Effect.Effect<WebViewerDocumentResolution, unknown> {
  return Effect.gen(function* () {
    const { staticDemoHtml, metadata } = yield* Effect.try({
      try: () => {
        const html = getStaticDemoWebViewerHtml({
          contentId: params.contentId,
          demoId: params.demoId,
          sourceUrl,
        });
        return {
          staticDemoHtml: html,
          metadata:
            html == null
              ? null
              : extractLiveWebViewerMetadata({
                  html,
                  sourceUrl,
                  runtimeConfig: params.runtimeConfig,
                }),
        };
      },
      catch: (error) => error,
    });

    const entity = yield* Effect.tryPromise({
      try: () => buildUnsavedWebViewerEntity({ sourceUrl, userId, metadata }),
      catch: (error) => error,
    });

    const document = yield* Effect.try({
      try: () =>
        staticDemoHtml == null
          ? buildLiveProxyDocument({
              sourceUrl,
              runtimeConfig: params.runtimeConfig,
              metadata,
            })
          : buildSnapshotDocument(staticDemoHtml),
      catch: (error) => error,
    });
    return {
      status: "resolved",
      resolvedDocument: { entity, sourceUrl, document },
    };
  });
}

export function resolveWebViewerDocument(
  params: WebViewerResolveParams,
): Effect.Effect<WebViewerDocumentResolution, unknown> {
  const { contentEntity } = params;
  if (contentEntity) {
    return Effect.try({
      try: () => buildSavedWebViewerDocument(params, contentEntity),
      catch: (error) => error,
    });
  }

  const sourceUrl = params.url?.trim();
  if (!sourceUrl) {
    return Effect.fail(
      new Error("Web viewer requires either a saved web entity or a URL"),
    );
  }

  return Effect.gen(function* () {
    const contentType = yield* Effect.try({
      try: () => detectContentType(sourceUrl),
      catch: (error) => error,
    });
    if (contentType !== "web") {
      // The save has no signal, so it finishes after the viewer closes.
      const entity = yield* Effect.tryPromise({
        try: () =>
          params.bgModules.pageInteractions.saveContentEntity({
            data: {
              url: sourceUrl,
              title: sourceUrl,
            },
          }),
        catch: (error) => error,
      });
      return yield* Effect.try({
        try: () => buildNewlySavedWebViewerDocument(params, sourceUrl, entity),
        catch: (error) => error,
      });
    }

    const { userId } = params;
    if (!userId) {
      return yield* Effect.fail(
        new Error("Web viewer requires a user session for raw web URLs"),
      );
    }
    return yield* resolveUnsavedWebViewerDocument(params, sourceUrl, userId);
  });
}

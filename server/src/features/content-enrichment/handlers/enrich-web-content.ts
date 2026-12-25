import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { getFaviconAssetPathForUrl } from "@app/common/features/core/utils/content/favicon-asset-path";
import {
  fetchFaviconData,
  fetchFaviconExhaustive,
  inferMimeTypeFromUrl,
} from "~/features/core/utils/fetch-favicon";
import type {
  PageEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import { base64ToBytes } from "@app/common/features/core/utils/blob-utils";
import { decodeHTML } from "@app/common/features/core/utils/html-utils";
import { getGlobalImageAssetPath } from "~/features/core/utils/image-url";
import { parseDocument, DomUtils } from "htmlparser2";
import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync, databaseStep } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  createDeferredEnrichContentResult,
  type EnrichContentResult,
} from "../../core/utils/deferred-enrichment";
import { extractHtmlText } from "../../core/utils/extract-html-text";
import { reportAsyncEnrichmentIssue } from "../utils/error-reporting";
import {
  uploadOriginalRemoteImageEffect,
  uploadRemoteImageWithRailwayFallbackEffect,
} from "../utils/remote-image-storage";
import {
  RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
  RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
} from "../types";

type EnrichWebContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
};

const SOCIAL_PREVIEW_IMAGE_META_KEYS = new Set([
  "og:image",
  "og:image:url",
  "og:image:secure_url",
  "twitter:image",
  "twitter:image:src",
]);

type PageLikeContentType = "web" | "substack";
type PageLikeEntity = PageEntity | SubstackPostEntity;

function toPageMetadata(metadata: unknown): Partial<PageLikeEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<PageLikeEntity>;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolvePreviewImageUrl(
  rawUrl: string,
  pageUrl: string | undefined,
): string | undefined {
  const normalizedRawUrl = decodeHTML(rawUrl.trim());
  if (!normalizedRawUrl) {
    return undefined;
  }

  try {
    const resolvedUrl = pageUrl
      ? new URL(normalizedRawUrl, pageUrl)
      : new URL(normalizedRawUrl);
    if (resolvedUrl.protocol !== "http:" && resolvedUrl.protocol !== "https:") {
      return undefined;
    }

    return resolvedUrl.toString();
  } catch {
    return undefined;
  }
}

function extractSocialPreviewImageUrl(params: {
  html?: string;
  pageUrl?: string;
  fallbackImageUrl?: string;
}): string | undefined {
  if (params.html?.trim()) {
    const document = parseDocument(params.html);
    const metaTags = DomUtils.getElementsByTagName(
      "meta",
      document.children,
      true,
    );

    for (const meta of metaTags) {
      const key = (meta.attribs?.property ?? meta.attribs?.name ?? "")
        .trim()
        .toLowerCase();
      if (!SOCIAL_PREVIEW_IMAGE_META_KEYS.has(key)) {
        continue;
      }

      const content = meta.attribs?.content?.trim();
      if (!content) {
        continue;
      }

      const imageUrl = resolvePreviewImageUrl(content, params.pageUrl);
      if (imageUrl) {
        return imageUrl;
      }
    }
  }

  const fallbackImageUrl = asNonEmptyString(params.fallbackImageUrl);
  return fallbackImageUrl
    ? resolvePreviewImageUrl(fallbackImageUrl, params.pageUrl)
    : undefined;
}

function uploadSocialPreviewImage(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  sourceUrl: string;
  contentType: PageLikeContentType;
  preferOriginalUpload?: boolean;
}): Effect.Effect<void, unknown> {
  if (params.preferOriginalUpload) {
    return uploadOriginalRemoteImageEffect({
      deps: params.deps,
      sourceUrl: params.sourceUrl,
      storagePath: getGlobalImageAssetPath(params.entityId),
      fetchFailureMessage: "Failed to fetch web social preview image",
    });
  }

  return uploadRemoteImageWithRailwayFallbackEffect({
    deps: params.deps,
    entityId: params.entityId,
    sourceUrl: params.sourceUrl,
    storagePath: getGlobalImageAssetPath(params.entityId),
    contentType: params.contentType,
    optimizeStage: "optimize-og-meta-image",
    fetchFailureMessage: "Failed to fetch web social preview image",
    quality: RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
    maxDimension: RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
    userId: params.deps.userId ?? undefined,
  });
}

function uploadPageFavicon(params: {
  deps: FunctionHandlerDeps;
  pageUrl: string;
  sourceUrl?: string;
}): Effect.Effect<{ sourceUrl: string; assetPath: string } | null, unknown> {
  return Effect.gen(function* () {
    const assetPath = getFaviconAssetPathForUrl(params.pageUrl);
    if (!assetPath) {
      return null;
    }

    const discovery = params.deps.services.faviconDiscovery;
    let faviconUrl: string | null = params.sourceUrl ?? null;
    let faviconData: string | null = null;

    if (faviconUrl) {
      faviconData = yield* fetchFaviconData({
        discovery,
        url: faviconUrl,
        logFailures: false,
      });
    } else {
      const { hostname } = yield* attemptSync(() => new URL(params.pageUrl));
      const result = yield* fetchFaviconExhaustive({
        discovery,
        domain: hostname,
      });
      faviconUrl = result.favicon_url;
      faviconData = result.faviconData;
    }

    if (!faviconUrl || !faviconData) {
      return null;
    }

    const bytes = yield* attemptSync(() => base64ToBytes(faviconData));
    const icon = {
      storagePath: assetPath,
      bytes,
      contentType: inferMimeTypeFromUrl(faviconUrl) ?? "image/png",
    };
    yield* Effect.uninterruptible(
      attempt(() =>
        params.deps.storage.contentEnrichment.uploadImageAsset(icon),
      ),
    );

    return { sourceUrl: faviconUrl, assetPath };
  });
}

async function extractWebSummarySourceText(
  metadata: Partial<PageLikeEntity>,
): Promise<string | undefined> {
  const fullText = asNonEmptyString(metadata.full_text);
  if (fullText) {
    return fullText;
  }

  const html = asNonEmptyString(metadata.html);
  if (!html) {
    return undefined;
  }

  return asNonEmptyString(await extractHtmlText(html));
}

function generateWebSummary(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  contentType: PageLikeContentType;
  metadata: Partial<PageLikeEntity>;
}): Effect.Effect<string | undefined, unknown> {
  return Effect.gen(function* () {
    const sourceText = yield* attempt(() =>
      extractWebSummarySourceText(params.metadata),
    );
    if (!sourceText) {
      return undefined;
    }

    return yield* attempt((signal) =>
      params.deps.contentSummaryWorkflow.summarizeForIndexing({
        text: sourceText,
        signal,
        userId: params.deps.userId,
        onError: async (error) => {
          reportAsyncEnrichmentIssue({
            backendSentry: params.deps.services.backendSentry,
            error,
            contentType: params.contentType,
            stage: "generate-summary",
            entityId: params.entityId,
            userId: params.deps.userId,
          });
          await params.deps.contentProcessingWorkflow.recordSummaryAiConnectionUnavailable(
            {
              deps: params.deps,
              contentEntityId: params.entityId,
              error,
            },
          );
        },
      }),
    );
  });
}

function buildOutput(params: {
  rowId: string;
  type: PageLikeContentType;
  metadata: Partial<PageLikeEntity>;
  updated: boolean;
  message?: string;
  includeEntity?: boolean;
}): EnrichContentOutput {
  return {
    success: true,
    updated: params.updated,
    message: params.message,
    ...(params.includeEntity
      ? {
          entity: {
            ...params.metadata,
            id: params.rowId,
            type: params.type,
          } as PageLikeEntity,
        }
      : {}),
  };
}

const enrichWebContentEffect = Effect.fnUntraced(function* (
  payload: EnrichWebContentInput,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
): Effect.fn.Return<EnrichContentResult, unknown> {
  const entityId = payload.entity_id?.trim();
  if (!entityId) {
    return {
      success: true,
      updated: false,
      message: "No-op: missing entity_id",
    };
  }

  const row = yield* attempt(() =>
    deps.storage.contentEnrichment.getContentEntity(entityId),
  );

  if (!row) {
    return {
      success: true,
      updated: false,
      message: `No-op: web content entity ${entityId} not found`,
    };
  }

  if (row.type !== "web" && row.type !== "substack") {
    return {
      success: true,
      updated: false,
      message: `No-op: expected page-like content entity, got ${row.type}`,
    };
  }

  const contentType = row.type as PageLikeContentType;
  // The preview image fallback and the summary read the stored page HTML.
  const metadata = toPageMetadata(
    yield* attempt(() =>
      deps.storage.contentBodies.hydrateBodies(
        toPageMetadata(row.metadata) as Record<string, unknown>,
        { html: true },
      ),
    ),
  );
  const pageUrl =
    asNonEmptyString(metadata.canonical_url) ?? asNonEmptyString(metadata.url);
  const storedPreviewImageUrl = asNonEmptyString(metadata.image_url);
  const storedFaviconUrl = asNonEmptyString(metadata.favicon_url);
  const sourceUrl = storedPreviewImageUrl
    ? extractSocialPreviewImageUrl({
        pageUrl,
        fallbackImageUrl: storedPreviewImageUrl,
      })
    : extractSocialPreviewImageUrl({
        html: metadata.html,
        pageUrl,
      });
  const faviconSourceUrl =
    pageUrl && storedFaviconUrl
      ? resolvePreviewImageUrl(storedFaviconUrl, pageUrl)
      : undefined;
  const shouldUseStoredPreviewImage = storedPreviewImageUrl != null;
  const metadataPatch: Partial<PageLikeEntity> = {};
  const outputMetadata: Partial<PageLikeEntity> = { ...metadata };
  const messages: string[] = [];
  let updated = false;

  const reportIssue = (
    stage: string,
    error: unknown,
    extras: Record<string, string>,
  ) =>
    Effect.sync(() =>
      reportAsyncEnrichmentIssue({
        backendSentry: deps.services.backendSentry,
        error,
        contentType,
        stage,
        entityId: row.id,
        userId: deps.userId,
        extras,
      }),
    );
  const storePreviewImage = sourceUrl
    ? uploadSocialPreviewImage({
        deps,
        entityId: row.id,
        sourceUrl,
        contentType,
        preferOriginalUpload: shouldUseStoredPreviewImage,
      }).pipe(
        Effect.as(true),
        Effect.catch((error) =>
          reportIssue("download-og-meta-image", error, { sourceUrl }).pipe(
            Effect.as(false),
          ),
        ),
      )
    : Effect.succeed(undefined);
  const storeFavicon =
    pageUrl && (!storedFaviconUrl || faviconSourceUrl)
      ? uploadPageFavicon({ deps, pageUrl, sourceUrl: faviconSourceUrl }).pipe(
          Effect.map((favicon) => ({ favicon, failed: false })),
          Effect.catch((error) =>
            reportIssue("download-favicon", error, { pageUrl }).pipe(
              Effect.as({ favicon: null, failed: true }),
            ),
          ),
        )
      : Effect.succeed(undefined);

  const [previewImageStored, faviconResult] = yield* Effect.all(
    [storePreviewImage, storeFavicon],
    { concurrency: "unbounded" },
  );

  if (previewImageStored === true && sourceUrl) {
    updated = true;
    messages.push(
      `Stored web social preview image at ${getGlobalImageAssetPath(row.id)}`,
    );
    outputMetadata.image_url = sourceUrl;

    if (!storedPreviewImageUrl && metadata.image_url !== sourceUrl) {
      metadataPatch.image_url = sourceUrl;
    }
  } else if (previewImageStored === false) {
    messages.push("No-op: failed to store web social preview image");
  }

  if (faviconResult?.favicon) {
    const { favicon } = faviconResult;
    updated = true;
    messages.push(`Stored web favicon at ${favicon.assetPath}`);
    outputMetadata.favicon_url = favicon.sourceUrl;

    if (!storedFaviconUrl && metadata.favicon_url !== favicon.sourceUrl) {
      metadataPatch.favicon_url = favicon.sourceUrl;
    }
  } else if (faviconResult?.failed) {
    messages.push("No-op: failed to store web favicon");
  }

  if (Object.keys(metadataPatch).length > 0) {
    yield* attempt(() =>
      deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: row.id,
        patch: metadataPatch,
      }),
    );
  }

  const requiredResult = buildOutput({
    rowId: row.id,
    type: contentType,
    metadata: outputMetadata,
    updated,
    message:
      messages.length > 0
        ? messages.join("; ")
        : "No-op: web content has no enrichable images",
    includeEntity: payload.waitForEnrichment,
  });
  const storeSummary = Effect.gen(function* () {
    const summary = yield* generateWebSummary({
      deps,
      entityId: row.id,
      contentType,
      metadata,
    });
    const isNew = Boolean(summary && metadata.summary !== summary);
    if (isNew) {
      yield* databaseStep(() =>
        deps.storage.pageInteractions.patchContentEntityMetadata({
          contentEntityId: row.id,
          patch: { summary },
        }),
      );
    }
    return buildOutput({
      rowId: row.id,
      type: contentType,
      metadata: { ...outputMetadata, ...(summary ? { summary } : {}) },
      updated: isNew,
    });
  });
  return createDeferredEnrichContentResult({
    requiredResult,
    backgroundResult: runBoundaryEffect(storeSummary, options),
  });
});

export function enrichWebContent(
  payload: EnrichWebContentInput,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
): Promise<EnrichContentResult> {
  return runBoundaryEffect(
    enrichWebContentEffect(payload, deps, options),
    options,
  );
}

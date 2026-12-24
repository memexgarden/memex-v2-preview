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
import { attempt, attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  createDeferredEnrichContentResult,
  type EnrichContentResult,
} from "../../core/utils/deferred-enrichment";
import { extractHtmlText } from "../../core/utils/extract-html-text";
import { reportAsyncEnrichmentIssue } from "../utils/error-reporting";
import {
  uploadOriginalRemoteImage,
  uploadRemoteImageWithRailwayFallback,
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

async function uploadSocialPreviewImage(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  sourceUrl: string;
  contentType: PageLikeContentType;
  preferOriginalUpload?: boolean;
}): Promise<void> {
  if (params.preferOriginalUpload) {
    await uploadOriginalRemoteImage({
      deps: params.deps,
      sourceUrl: params.sourceUrl,
      storagePath: getGlobalImageAssetPath(params.entityId),
      fetchFailureMessage: "Failed to fetch web social preview image",
    });
    return;
  }

  await uploadRemoteImageWithRailwayFallback({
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

    const icon = {
      storagePath: assetPath,
      bytes: base64ToBytes(faviconData),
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

async function generateWebSummary(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  contentType: PageLikeContentType;
  metadata: Partial<PageLikeEntity>;
}): Promise<string | undefined> {
  const sourceText = await extractWebSummarySourceText(params.metadata);
  if (!sourceText) {
    return undefined;
  }

  return params.deps.contentSummaryWorkflow.summarizeForIndexing({
    text: sourceText,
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

export async function enrichWebContent(
  payload: EnrichWebContentInput,
  deps: FunctionHandlerDeps,
): Promise<EnrichContentResult> {
  const entityId = payload.entity_id?.trim();
  if (!entityId) {
    return {
      success: true,
      updated: false,
      message: "No-op: missing entity_id",
    };
  }

  const row = await deps.storage.contentEnrichment.getContentEntity(entityId);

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
    await deps.storage.contentBodies.hydrateBodies(
      toPageMetadata(row.metadata) as Record<string, unknown>,
      { html: true },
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

  const previewImagePromise = sourceUrl
    ? uploadSocialPreviewImage({
        deps,
        entityId: row.id,
        sourceUrl,
        contentType,
        preferOriginalUpload: shouldUseStoredPreviewImage,
      })
        .then(() => true)
        .catch((error) => {
          reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType,
            stage: "download-og-meta-image",
            entityId: row.id,
            userId: deps.userId,
            extras: {
              sourceUrl,
            },
          });
          return false;
        })
    : Promise.resolve(undefined);
  const faviconPromise =
    pageUrl && (!storedFaviconUrl || faviconSourceUrl)
      ? runBoundaryEffect(
          uploadPageFavicon({
            deps,
            pageUrl,
            sourceUrl: faviconSourceUrl,
          }),
        )
          .then((favicon) => ({ favicon, failed: false }))
          .catch((error) => {
            reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType,
              stage: "download-favicon",
              entityId: row.id,
              userId: deps.userId,
              extras: {
                pageUrl,
              },
            });
            return { favicon: null, failed: true };
          })
      : Promise.resolve(undefined);

  const [previewImageStored, faviconResult] = await Promise.all([
    previewImagePromise,
    faviconPromise,
  ]);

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
    await deps.storage.pageInteractions.patchContentEntityMetadata({
      contentEntityId: row.id,
      patch: metadataPatch,
    });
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
  const summaryPromise = generateWebSummary({
    deps,
    entityId: row.id,
    contentType,
    metadata,
  }).then(async (summary): Promise<EnrichContentOutput> => {
    if (summary && metadata.summary !== summary) {
      await deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: row.id,
        patch: { summary },
      });
    }
    return buildOutput({
      rowId: row.id,
      type: contentType,
      metadata: { ...outputMetadata, ...(summary ? { summary } : {}) },
      updated: Boolean(summary && metadata.summary !== summary),
    });
  });
  return createDeferredEnrichContentResult({
    requiredResult,
    backgroundResult: summaryPromise,
  });
}

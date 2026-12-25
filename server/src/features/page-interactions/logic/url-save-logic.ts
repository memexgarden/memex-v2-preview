import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  detectContentType,
  getAbsoluteLinkedInPostUrlFromRelativeUrl,
  getContentIdForUrl,
  isUuidString,
  normalizeUrl,
  normalizeWebContentEntityForResponse,
  type ContentEntity,
  type FetchedPublicUrlContent,
  type FunctionHandlerDeps,
  type SaveContentUrlInput,
  type SaveContentUrlOutput,
} from "../utils/save-content-entity-shared";

import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import { getContentProcessingBillingContext } from "../../core/utils/content-processing-billing-context";
import { getReturnedContentEntityId } from "~/features/core/utils/get-returned-content-entity-id";
import { getUserLibraryEntryForContentId } from "../utils/get-user-library-entry-for-content-id";
import { isForcedRetryProcessingPayload } from "../utils/is-forced-retry-processing-payload";
import { isImageUrl } from "../utils/is-image-url";
import { buildSavedPageSavePayload } from "../utils/build-saved-page-save-payload";
import { resolveSaveContentUrlInputRedirects } from "../utils/resolve-save-content-url-input-redirects";
import { withForcedRetryProcessing } from "~/features/core/utils/with-forced-retry-processing";
import type { PersonalCopyEvidence } from "../utils/page-content-retrieval-types";

const getFetchedImageMimeType = (
  contentType: string | undefined,
): string | null => {
  const mimeType = contentType?.split(";")[0]?.trim().toLowerCase();
  return mimeType?.startsWith("image/") ? mimeType : null;
};

const getFetchedImageFileName = (url: string, mimeType: string): string => {
  const extensionByMimeType: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "image/avif": "avif",
  };

  try {
    const parsedUrl = new URL(url);
    const pathName = decodeURIComponent(
      parsedUrl.pathname.split("/").filter(Boolean).at(-1) ?? "",
    ).trim();
    if (pathName) {
      return pathName;
    }
  } catch {
    // Fall through to the deterministic generated file name.
  }

  return `shared-image.${extensionByMimeType[mimeType] ?? "png"}`;
};

import type { UrlSaveOperations } from "./types";

type UrlSaveLogicDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
  services: Pick<
    FunctionHandlerDeps["services"],
    "reddit" | "pageInteractions"
  >;
  hydrateBodies: FunctionHandlerDeps["storage"]["contentBodies"]["hydrateBodies"];
};

export class UrlSaveLogic extends Logic<
  UrlSaveLogicDeps,
  Record<string, never>
> {
  constructor(deps: UrlSaveLogicDeps) {
    super({ deps, initialState: {} });
  }

  saveContentUrl(params: {
    payload: SaveContentUrlInput;
    userId: string | null;
    processingRequestId?: string;
    operations: UrlSaveOperations;
  }): Effect.Effect<SaveContentUrlOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { payload, userId, processingRequestId, operations } = params;
      if (!userId) {
        return yield* Effect.fail(new Error("Authentication required"));
      }

      if (!payload.data.url?.trim()) {
        return yield* Effect.fail(new Error("URL is required"));
      }

      const resolvedPayload = yield* attempt(() =>
        resolveSaveContentUrlInputRedirects(payload, this.deps),
      );
      const resolvedUrl =
        getAbsoluteLinkedInPostUrlFromRelativeUrl(resolvedPayload.data.url) ??
        resolvedPayload.data.url;
      let absoluteResolvedPayload: SaveContentUrlInput =
        resolvedUrl === resolvedPayload.data.url
          ? resolvedPayload
          : {
              ...resolvedPayload,
              data: {
                ...resolvedPayload.data,
                url: resolvedUrl,
              },
            };
      const normalizedUrl = normalizeUrl(absoluteResolvedPayload.data.url);
      const initialInferredType = isImageUrl(normalizedUrl)
        ? "image"
        : detectContentType(absoluteResolvedPayload.data.url);
      const isInitialPageLike =
        initialInferredType === "web" || initialInferredType === "substack";
      const canUseSavedPage =
        isInitialPageLike && !isForcedRetryProcessingPayload(payload);
      const savedPage = canUseSavedPage
        ? yield* operations.findReusableSavedPage({
            payload,
            externalId: getContentIdForUrl(absoluteResolvedPayload.data.url),
            browserHtml: absoluteResolvedPayload.data.html,
          })
        : null;
      const shouldFetchUrlContent =
        (isInitialPageLike && !savedPage) ||
        (initialInferredType === "image" && payload.waitForFetch === true);
      let fetchedContent: FetchedPublicUrlContent | undefined;
      let personalWebHtmlFallback: {
        html: string;
        savedHtml?: string;
        sourceId?: string;
        fetchError?: string;
        evidence: PersonalCopyEvidence;
      } | null = null;
      if (shouldFetchUrlContent) {
        const browserHtml = isInitialPageLike
          ? absoluteResolvedPayload.data.html?.trim()
            ? absoluteResolvedPayload.data.html
            : undefined
          : undefined;
        const retrieval = yield* operations.retrievePage({
          url: absoluteResolvedPayload.data.url,
          userId,
          processingRequestId,
          billingContext: getContentProcessingBillingContext({
            processingJobId: processingRequestId ?? crypto.randomUUID(),
            userId,
          }),
          browserHtml,
          title: absoluteResolvedPayload.data.title,
          ...(!browserHtml &&
          initialInferredType === "web" &&
          processingRequestId
            ? {
                loadStoredPersonalCopy: (error) =>
                  operations.readMemexV1HtmlFallback({
                    userId,
                    processingRequestId,
                    url: absoluteResolvedPayload.data.url,
                    error,
                  }),
              }
            : {}),
        });
        if (retrieval.kind === "public") {
          fetchedContent = retrieval.content;
          // The browser copy is only ever saved as a personal copy, never
          // in place of the shared page.
          if (browserHtml) {
            absoluteResolvedPayload = {
              ...absoluteResolvedPayload,
              data: {
                ...absoluteResolvedPayload.data,
                html: undefined,
              },
            };
          }
        } else {
          const fallback = {
            html: retrieval.sourceHtml,
            savedHtml: retrieval.html,
            sourceId: retrieval.memexV1SourceId,
            fetchError: retrieval.failure?.message,
            evidence: retrieval.evidence,
          };
          personalWebHtmlFallback = fallback;
          absoluteResolvedPayload = {
            ...absoluteResolvedPayload,
            data: {
              ...absoluteResolvedPayload.data,
              html: retrieval.html,
            },
          };
          if (processingRequestId) {
            yield* attempt(() =>
              operations.patchProcessingResult({
                requestId: processingRequestId,
                resultPatch: {
                  personalWebHtmlFallback: {
                    used: true,
                    fetchError: fallback.fetchError,
                  },
                  ...(fallback.sourceId
                    ? {
                        memexV1WebHtmlFallback: {
                          used: true,
                          sourceId: fallback.sourceId,
                          fetchError: fallback.fetchError,
                        },
                      }
                    : {}),
                },
              }),
            );
          }
        }
      }
      const fetchedImageMimeType = getFetchedImageMimeType(
        fetchedContent?.contentType,
      );
      const savePayload = savedPage
        ? buildSavedPageSavePayload(payload, savedPage)
        : yield* operations.buildSavePayloadFromUrlInput({
            payload: absoluteResolvedPayload,
            userId,
            fetchedContent,
            personalWebHtmlFallback: personalWebHtmlFallback ?? undefined,
          });
      const savePayloadWithRequiredMedia =
        payload.waitForRequiredMediaEnrichment
          ? { ...savePayload, waitForRequiredMediaEnrichment: true }
          : savePayload;
      const savePayloadWithRetryProcessing = isForcedRetryProcessingPayload(
        payload,
      )
        ? withForcedRetryProcessing(savePayloadWithRequiredMedia)
        : savePayloadWithRequiredMedia;
      const saveResult = yield* operations.save(
        savePayloadWithRetryProcessing,
        savedPage,
      );
      const saveEntity = saveResult.entity as ContentEntity & {
        contentEntityId?: string;
      };
      const requestedLibraryId = savePayload.data.id;
      const candidateIds = [
        typeof requestedLibraryId === "string" ? requestedLibraryId : undefined,
        saveEntity.id,
        saveEntity.contentEntityId,
        isUuidString(saveEntity.id) ? saveEntity.id : undefined,
      ].filter((id): id is string => Boolean(id));

      let userLibraryEntry:
        | {
            id: string;
            contentId: string;
          }
        | undefined;
      for (const candidateId of candidateIds) {
        userLibraryEntry = yield* attempt(() =>
          getUserLibraryEntryForContentId({
            deps: this.deps,
            userId,
            contentEntityId: candidateId,
          }),
        );
        if (userLibraryEntry) {
          break;
        }
      }

      if (!userLibraryEntry) {
        return yield* Effect.fail(
          new Error("Failed to resolve user library entry for saved content"),
        );
      }

      const storedEntity = yield* attempt(() =>
        this.deps.storage.pageInteractions.getContentEntityByUserLibraryId(
          userLibraryEntry.id,
          userId,
          { includeHtml: true },
        ),
      );
      // The response derives `full_text` from the stored HTML (and keeps the
      // HTML only with `includeHtml`) and carries the stored transcripts, as it
      // did while both were inline in metadata.
      const hydratedEntity = storedEntity
        ? yield* attempt(() =>
            this.deps.hydrateBodies(storedEntity, {
              html: true,
              transcripts: true,
            }),
          )
        : storedEntity;

      const responseEntity = yield* attempt(() =>
        normalizeWebContentEntityForResponse(
          (hydratedEntity ?? saveResult.entity) as ContentEntity,
          {
            includeHtml: payload.includeHtml === true,
          },
        ),
      );
      const responseEntityId = getReturnedContentEntityId(responseEntity);
      const originalEntityId = getReturnedContentEntityId(saveResult.entity);
      const responseEntities =
        saveResult.entities.length > 0
          ? saveResult.entities.map((entity) => {
              const entityId = getReturnedContentEntityId(entity);
              return entityId === originalEntityId ||
                entityId === responseEntityId
                ? responseEntity
                : entity;
            })
          : [responseEntity];

      return {
        entity: responseEntity,
        entities: responseEntities,
        tags: saveResult.tags ?? [],
        isNew: saveResult.isNew,
        ...(payload.waitForFetch === true &&
        fetchedContent?.bytes.byteLength &&
        fetchedImageMimeType
          ? {
              fetchedImage: {
                bytesBase64: arrayBufferToBase64(fetchedContent.bytes),
                mimeType: fetchedImageMimeType,
                fileName: getFetchedImageFileName(
                  fetchedContent.url || resolvedPayload.data.url,
                  fetchedImageMimeType,
                ),
              },
            }
          : {}),
      };
    });
  }
}

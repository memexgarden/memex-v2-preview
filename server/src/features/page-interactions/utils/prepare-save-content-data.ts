import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { getContentEntityCreatedAt } from "@app/common/features/page-interactions/utils/content-entity-created-at";
import { getContentProcessingBillingContext } from "../../core/utils/content-processing-billing-context";
import { normalizeTwitterProfileEntityForSave } from "../handlers/normalize-twitter-profile-entity-for-save";
import type { SavedPage } from "./find-reusable-saved-page";
import { findReusableSavedPage } from "./find-reusable-saved-page";
import { fetchPublicUrlContent } from "./fetch-public-url-content";
import { getBookAliasKeys } from "./get-book-alias-keys";
import { getIncomingTiktokSourceUrl } from "./get-incoming-tiktok-source-url";
import type { InitializedPdfSave } from "./initialize-pdf-save";
import { initializePdfSave } from "./initialize-pdf-save";
import { isForcedRetryProcessingPayload } from "./is-forced-retry-processing-payload";
import { normalizeBookEntityForSave } from "./normalize-book-entity-for-save";
import { normalizeGeneratedUuidContentEntityId } from "./normalize-generated-uuid-content-entity-id";
import { normalizeTypedWebEntityContentTypeFromUrl } from "./normalize-typed-web-entity-content-type-from-url";
import { resolveTikTokSourceUrl } from "./resolve-tik-tok-source-url";
import type {
  BookContentEntity,
  ChatGPTContentEntity,
  ContentEntity,
  FunctionHandlerDeps,
  PageEntity,
  SubstackPostEntity,
} from "./save-content-entity-shared";
import {
  getContentIdForUrl,
  getTikTokVideoIdFromUrl,
  isSharedContentType,
  normalizeUrl,
  WebFetchFailedError,
} from "./save-content-entity-shared";
import { updateTiktokPrimaryVideoOriginalUrl } from "./update-tiktok-primary-video-original-url";
import type { SaveContentInputInternal } from "../logic/types";

export type PreparedSaveContentData = {
  /** The payload with the normalized data. */
  payload: SaveContentInputInternal;
  contentType: string;
  entityData: Partial<ContentEntity>;
  externalId: SaveContentInputInternal["data"]["external_id"];
  bookAliasKeys: string[];
  initializedPdfSave: InitializedPdfSave | undefined;
  requestedCreatedAt: ReturnType<typeof getContentEntityCreatedAt>;
  pageContentValidated: boolean;
  /** The stored copy that this save uses. Its content stays as it is. */
  savedPage: SavedPage | null;
};

/** Normalizes the data of a save and finds its type and external ID. */
export function prepareSaveContentData(params: {
  payload: SaveContentInputInternal;
  deps: Pick<
    FunctionHandlerDeps,
    "pageInteractionsRuntimeWorkflow" | "services" | "storage" | "userId"
  >;
  authUserId: string;
  processingRequestId?: string;
  pageContentValidated: boolean;
  savedPage: SavedPage | null;
}): Effect.Effect<PreparedSaveContentData, unknown> {
  return Effect.gen(function* () {
    const { deps, authUserId, processingRequestId } = params;
    let { payload, pageContentValidated, savedPage } = params;
    let { data } = payload;
    const normalizedData = normalizeTwitterProfileEntityForSave(
      normalizeTypedWebEntityContentTypeFromUrl(data),
    );
    if (normalizedData !== data) {
      payload = {
        ...payload,
        data: normalizedData,
      };
      data = normalizedData;
    }
    const uuidNormalizedData = normalizeGeneratedUuidContentEntityId(data);
    if (uuidNormalizedData !== data) {
      payload = {
        ...payload,
        data: uuidNormalizedData,
      };
      data = uuidNormalizedData;
    }
    const requestedCreatedAt = getContentEntityCreatedAt(data);
    let contentType = (data.type as string) || "";
    const isSharedType = isSharedContentType(contentType);
    let entityData: Partial<ContentEntity> = data;
    let externalId =
      data.external_id ??
      (isSharedType && typeof data.url === "string"
        ? getContentIdForUrl(data.url)
        : undefined);
    let bookAliasKeys: string[] = [];
    if (contentType === "book" && data.type === "book") {
      entityData = normalizeBookEntityForSave(
        data as Partial<BookContentEntity>,
      );
      externalId = entityData.external_id;
      bookAliasKeys = getBookAliasKeys(
        entityData as Partial<BookContentEntity>,
      );
    }
    if (
      (contentType === "chatgpt" || contentType === "claude") &&
      (data.type === "chatgpt" || data.type === "claude") &&
      typeof data.url === "string" &&
      data.url.trim().length > 0
    ) {
      externalId = getContentIdForUrl(data.url);
      entityData = {
        ...data,
        external_id: externalId,
        normalized_url:
          (data as Partial<ChatGPTContentEntity>).normalized_url ??
          normalizeUrl(data.url),
      } as Partial<ContentEntity>;
    }
    if (
      (contentType === "web" || contentType === "substack") &&
      (data.type === "web" || data.type === "substack") &&
      typeof data.url === "string" &&
      data.url.trim().length > 0
    ) {
      externalId = data.external_id ?? getContentIdForUrl(data.url);
      entityData = {
        ...data,
        external_id: externalId,
        normalized_url:
          (data as Partial<PageEntity | SubstackPostEntity>).normalized_url ??
          normalizeUrl(data.url),
      } as Partial<PageEntity | SubstackPostEntity>;
    }
    if (
      (contentType === "web" || contentType === "substack") &&
      (data.type === "web" || data.type === "substack") &&
      !pageContentValidated
    ) {
      const isRetry = isForcedRetryProcessingPayload(payload);
      const findSavedPage = findReusableSavedPage({
        payload,
        externalId: externalId as string | undefined,
        browserHtml: data.html,
        deps,
      });
      savedPage = isRetry ? null : yield* findSavedPage;
      if (!savedPage) {
        const billingContext = getContentProcessingBillingContext({
          processingJobId: processingRequestId ?? crypto.randomUUID(),
          userId: deps.userId,
        });
        const { pageRetrieval, preparation } =
          deps.pageInteractionsRuntimeWorkflow;
        data = yield* preparation
          .applyPublicWebDetectionForTypedSave(
            entityData as Partial<PageEntity | SubstackPostEntity>,
            (params) =>
              pageRetrieval.retrieve(
                {
                  ...params,
                  userId: deps.userId,
                  processingRequestId,
                  billingContext,
                },
                payload.requireSharedWebPage
                  ? (fetchParams) =>
                      fetchPublicUrlContent({
                        ...fetchParams,
                        ignoreConfiguredPrivateHosts: true,
                      })
                  : undefined,
              ),
            payload.requireSharedWebPage,
          )
          .pipe(
            // Without this, a note that failed once would fail again for each
            // retry while the site is down, also when the user has the page.
            Effect.catch((error) =>
              Effect.gen(function* () {
                if (isRetry && error instanceof WebFetchFailedError) {
                  savedPage = yield* findSavedPage;
                }
                return savedPage ?? (yield* Effect.fail(error));
              }),
            ),
          );
        entityData = data;
      }
      payload = { ...payload, data };
      contentType = data.type ?? contentType;
      pageContentValidated = true;
    }
    if (savedPage) {
      const { published_at: requestedPublishedAt } = params.payload
        .data as Partial<SavedPage>;
      entityData = {
        ...savedPage,
        published_at: savedPage.published_at ?? requestedPublishedAt,
      } as Partial<ContentEntity>;
      data = entityData;
      payload = { ...payload, data };
      contentType = savedPage.type;
      externalId = savedPage.external_id;
    }
    let initializedPdfSave: InitializedPdfSave | undefined;
    if (contentType === "pdf" && data.type === "pdf") {
      initializedPdfSave = yield* initializePdfSave({
        pdfData: data,
        payload,
        deps,
        authUserId,
        processingRequestId,
      });
      entityData = initializedPdfSave.entity;
      externalId = initializedPdfSave.fingerprint;
    }
    if (contentType === "tiktok" && data.type === "tiktok" && !externalId) {
      const sourceUrl = getIncomingTiktokSourceUrl(data);
      if (!sourceUrl) {
        return yield* Effect.fail(
          new Error("Only TikTok video URLs are supported"),
        );
      }

      const resolvedSourceUrl = yield* resolveTikTokSourceUrl(
        sourceUrl,
        deps.services.pageInteractions,
      );
      externalId = getTikTokVideoIdFromUrl(resolvedSourceUrl);
      if (!externalId) {
        return yield* Effect.fail(
          new Error("Only TikTok video URLs are supported"),
        );
      }

      entityData = updateTiktokPrimaryVideoOriginalUrl(data, resolvedSourceUrl);
    }
    entityData = yield* attempt(() =>
      deps.pageInteractionsRuntimeWorkflow.normalizePdfViewerSelectorExternalIdForSave(
        entityData,
      ),
    );
    return {
      payload,
      contentType,
      entityData,
      externalId,
      bookAliasKeys,
      initializedPdfSave,
      requestedCreatedAt,
      pageContentValidated,
      savedPage,
    };
  });
}

import { Effect } from "effect";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import {
  PAGE_HELPER_ALLOWED_CALLS,
  type PageHelperAllowedModule,
  MOBILE_PAGE_CONTENT_MAX_LENGTH,
} from "@/features/mobile-browser/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { isYoutubeShortsSaveType } from "@app/common/features/content-tags/types";
import { withRpcSignal } from "@/features/web-extension-rpc/utils/with-rpc-signal";
import type { RegisteredModule } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
import {
  getContentEntityReferenceIds,
  type AnnotationEntity,
  type ContentEntity,
} from "@app/common/features/page-interactions/types";
import { PROTOCOL_PATTERN } from "@app/common/features/core/utils/url-utils/normalize";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import {
  getAuthorizedSelectorIds,
  getOwnAnnotationIds,
  getPageAnnotations,
  getPageEntityIds,
  getPageIdentity,
  getSiteButtonSite,
  isEntityOfPage,
  isSameSiteUrl,
  isAuthorizedNewImageLink,
  reserveCreationId,
  canCreateWithId,
} from "./page-scope";
import { saveScopedAnnotationEffect } from "./scoped-annotation-save";
import { createScopedSettingsModule } from "./scoped-settings-module";
import { createPageCalls, readPageAccount } from "./scoped-page-write";
import {
  boundedHtml,
  hasAliasFields,
  isOwnSiteExternalId,
  isSameImageLink,
  limitSaveContentResult,
  limitSavedEntity,
  reject,
  requireObject,
  requireString,
  requireStringList,
  sanitizeSaveData,
  toModule,
  withoutFields,
} from "./scoped-module-sanitizers";
import type {
  PageHelperScopeAccess,
  ResolvedMobileSidebarPageScope,
} from "../../types";

type GlobalLogic = OptionsContextType["globalLogic"];

/** Longest page HTML the sidebar view takes from the page, in characters. */
export const MAX_PAGE_HTML_LENGTH = MOBILE_PAGE_CONTENT_MAX_LENGTH;
/** Largest image the page may upload, as base64 characters. */
const MAX_IMAGE_BASE64_LENGTH = 7_000_000;
/** Most unused ids `generateContentId` keeps per document. */
const MAX_MINTED_IDS = 500;

export function readPageContent(value: unknown): {
  text: string;
  html: string;
} {
  const content = requireObject(value, "page content");
  const bounded = (field: unknown) =>
    typeof field === "string" && field.length <= MAX_PAGE_HTML_LENGTH
      ? field
      : "";
  return {
    text: bounded(content.innerText),
    html: bounded(content.cleanedHtml),
  };
}

/** The library item of the page's own site that the page asks about. */
function readLibraryLookup(
  scope: ResolvedMobileSidebarPageScope,
  params: unknown,
): { externalId: string; normalizedUrl?: string } {
  const request = requireObject(params, "params");
  const externalId = requireString(request.externalId, "externalId");
  if (request.normalizedUrl == null) {
    if (!isOwnSiteExternalId(externalId, scope.pageUrl)) {
      reject("an item of another site");
    }
    return { externalId };
  }
  const normalizedUrl = requireString(request.normalizedUrl, "normalizedUrl");
  const url = PROTOCOL_PATTERN.test(normalizedUrl)
    ? normalizedUrl
    : `https://${normalizedUrl}`;
  if (!isSameSiteUrl(url, scope.pageUrl)) {
    reject("the URL is not of this site");
  }
  // The id is derived here, so the page cannot ask about others.
  const identity = getPageIdentity(url);
  if (!identity) {
    reject("this URL");
  }
  return { externalId: identity.externalId, normalizedUrl };
}

/**
 * The background calls the sidebar view serves the page helper, one module
 * per entry of `PAGE_HELPER_ALLOWED_CALLS`, each checked against the page
 * scope of the document that made the call. Methods outside the list do not
 * exist, and the transport answers them with an error. Answers go back only
 * while that document is still the app's page.
 */
export function createPageHelperScopedModules(deps: {
  bgModules: BackgroundModuleRemoteInterfaces;
  globalLogic: GlobalLogic;
  scopeAccess: PageHelperScopeAccess;
  /** The account that the page has; undefined is unknown, null is signed out. */
  getPageUserId(): string | null | undefined;
  reportError(error: unknown, context: string): void;
}): Record<PageHelperAllowedModule, RegisteredModule> {
  const { bgModules, globalLogic, scopeAccess, reportError } = deps;
  const { pageInteractions } = bgModules;

  /** The answer for the document that asked, or an error once it left. */
  const answer = <T>(scope: ResolvedMobileSidebarPageScope, value: T): T => {
    if (!scopeAccess.isCurrentScope(scope)) {
      reject("the page changed");
    }
    return value;
  };

  /** A save that can add the page or another item to the library. */
  const requireCredits = () => {
    if (!globalLogic.isActionAllowed({ showPricingModal: true })) {
      throw new SaveInsufficientCreditsError();
    }
  };

  const pageAccountDeps = {
    globalLogic,
    getPageUserId: () => deps.getPageUserId(),
  };
  const { pageCall, pageWrite, pageAccountRead } = createPageCalls({
    ...pageAccountDeps,
    scopeAccess,
  });

  /** Reads the save of a post of the page's own site from its feed. */
  const readFeedSave = <SaveType = never>(
    scope: ResolvedMobileSidebarPageScope,
    params: unknown,
    readSaveType: (saveType: string) => SaveType = (saveType) =>
      saveType as never,
  ) => {
    const request = requireObject(params, "params");
    if (!isSameSiteUrl(request.url, scope.pageUrl)) {
      reject("the URL is not of this site");
    }
    const saveType = readSaveType(requireString(request.saveType, "saveType"));
    requireCredits();
    return { url: request.url, saveType };
  };
  const answerFeedReceipt = (
    scope: ResolvedMobileSidebarPageScope,
    receipt: { processingRequestId: string },
  ) =>
    answer(scope, {
      ok: true,
      processingRequestId: receipt.processingRequestId,
    });

  const pageInteractionsModule = {
    saveAnnotationWithRelationships: (params: unknown) =>
      runCacheRead(
        saveScopedAnnotationEffect(
          {
            globalLogic,
            pageInteractions,
            onboarding: bgModules.onboarding,
            scopeAccess,
            account: readPageAccount(pageAccountDeps),
            requireCredits,
            answer,
            reportError,
          },
          params,
        ),
      ),
    updateSelector: pageWrite({
      check: (scope, params) => {
        const selector = requireObject(
          requireObject(params, "params").selector,
          "selector",
        );
        const state = globalLogic.state;
        const existing =
          typeof selector.id === "string"
            ? state.contentEntities[selector.id]
            : undefined;
        if (
          typeof selector.id !== "string" ||
          !getAuthorizedSelectorIds(scope).has(selector.id) ||
          typeof selector.target_id !== "string" ||
          !getPageEntityIds(state, scope).has(selector.target_id) ||
          hasAliasFields(selector) ||
          existing == null ||
          (existing as { target_id?: string }).target_id !== selector.target_id
        ) {
          reject("this highlight");
        }
        // The image a highlight shows is set when it is made, never by an
        // update from the page.
        if (
          !isSameImageLink(selector, existing) ||
          (!scope.loadedSelectorIds.has(selector.id) &&
            !isAuthorizedNewImageLink(scope, selector.image_id))
        ) {
          reject("a change of the image of this highlight");
        }
        return ({ expectedUserId }) =>
          cacheRead(() =>
            pageInteractions.updateSelector({
              expectedUserId,
              selector: withoutFields(selector, [
                "user_id",
                "tag_ids",
              ]) as never,
            }),
          );
      },
      finish: (scope) => answer(scope, undefined),
    }),
    deleteSelector: pageWrite({
      check: (scope, params) => {
        const selectorContentId = requireString(
          requireObject(params, "params").selectorContentId,
          "selectorContentId",
        );
        if (!getAuthorizedSelectorIds(scope).has(selectorContentId)) {
          reject("this highlight");
        }
        return ({ expectedUserId }) =>
          cacheRead(() =>
            pageInteractions.deleteSelector({
              selectorContentId,
              expectedUserId,
            }),
          ).pipe(Effect.as(selectorContentId));
      },
      finish: (scope, selectorContentId) => {
        globalLogic.removeViewerSelectorFromCache(selectorContentId);
        return answer(scope, undefined);
      },
    }),
    deleteAnnotation: pageWrite({
      check: (scope, params) => {
        const annotationContentId = requireString(
          requireObject(params, "params").annotationContentId,
          "annotationContentId",
        );
        const state = globalLogic.state;
        if (!getOwnAnnotationIds(scope).has(annotationContentId)) {
          reject("this note");
        }
        const pageIds = getPageEntityIds(state, scope);
        const selectorIds = getAuthorizedSelectorIds(scope);
        const annotation = state.contentEntities[annotationContentId] as
          (AnnotationEntity & { reference_content_ids?: string[] }) | undefined;
        const referenceIds = [
          ...getContentEntityReferenceIds(
            state.referencesByContentEntityId[annotationContentId]
              ?.contentEntityIds,
          ),
          ...(annotation?.reference_content_ids ?? []),
        ];
        if (
          !referenceIds.every((id) => pageIds.has(id) || selectorIds.has(id))
        ) {
          reject("a note that refers to other items");
        }
        return ({ expectedUserId }) =>
          cacheRead(() =>
            pageInteractions.deleteAnnotation({
              annotationContentId,
              expectedUserId,
            }),
          ).pipe(Effect.as(annotationContentId));
      },
      finish: (scope, annotationContentId) => {
        // Drops the note and its references from the cache only.
        globalLogic.removeViewerSelectorFromCache(annotationContentId);
        return answer(scope, undefined);
      },
    }),
    generateContentId: pageCall({
      check: () => () => cacheRead(() => pageInteractions.generateContentId()),
      finish: (scope, id) => {
        if (scope.mintedIds.size >= MAX_MINTED_IDS) {
          const [oldestId] = scope.mintedIds;
          scope.mintedIds.delete(oldestId);
        }
        scope.mintedIds.add(id);
        return answer(scope, id);
      },
    }),
    getUserProfilesByIds: pageCall({
      check: (scope, params) => {
        const userIds = requireStringList(
          requireObject(params, "params").userIds,
          "userIds",
        );
        const authorIds = new Set(
          getPageAnnotations(globalLogic.state, scope).flatMap((annotation) =>
            annotation.user_id ? [annotation.user_id] : [],
          ),
        );
        if (!userIds.every((userId) => authorIds.has(userId))) {
          reject("people without notes on this page");
        }
        return () =>
          cacheRead((signal) =>
            withRpcSignal(pageInteractions, signal).getUserProfilesByIds({
              userIds,
            }),
          );
      },
      finish: (scope, sent) => answer(scope, sent),
    }),
    saveContentEntity: pageWrite({
      check: (scope, params) => {
        const request = requireObject(params, "params");
        const data = sanitizeSaveData(request.data, scope.pageUrl, "url-save");
        requireCredits();
        return (account) =>
          cacheRead(() =>
            pageInteractions.saveContentEntity({
              ...account,
              data: data as Partial<ContentEntity>,
              ...(request.responseMode === "receipt" ||
              request.responseMode === "content"
                ? { responseMode: request.responseMode }
                : {}),
              ...(request.waitForFetch === true ? { waitForFetch: true } : {}),
              ...(typeof request.waitForEnrichment === "boolean"
                ? { waitForEnrichment: request.waitForEnrichment }
                : {}),
              ...(data.html ? { skipFetchHydration: true } : {}),
            } as SaveContentItemInput),
          ).pipe(Effect.map((result) => ({ url: data.url, result })));
      },
      finish: (scope, { url, result }) => {
        scopeAccess.onPageSaveSettled(scope);
        return answer(scope, limitSaveContentResult(result, url));
      },
    }),
    createPageFromData: pageWrite({
      check: (scope, params) => {
        const request = requireObject(params, "params");
        const data = sanitizeSaveData(request.data, scope.pageUrl, "page-data");
        const html = boundedHtml(request.html);
        requireCredits();
        return (account) =>
          cacheRead(() =>
            pageInteractions.createPageFromData({
              ...account,
              data: data as Partial<ContentEntity> & { url: string },
              ...(html ? { html } : {}),
            }),
          ).pipe(Effect.map((entity) => ({ url: data.url, entity })));
      },
      finish: (scope, { url, entity }) => {
        scopeAccess.onPageSaveSettled(scope);
        return answer(scope, limitSavedEntity(entity, url));
      },
    }),
    saveTikTokFromFeed: pageWrite({
      check: (scope, params) => {
        const input = readFeedSave(scope, params);
        return (account) =>
          cacheRead(() =>
            pageInteractions.saveTikTokFromFeed({ ...input, ...account }),
          );
      },
      finish: answerFeedReceipt,
    }),
    saveYoutubeShortFromFeed: pageWrite({
      check: (scope, params) => {
        const { url, saveType } = readFeedSave(scope, params, (value) => {
          if (!isYoutubeShortsSaveType(value)) reject("this saveType");
          return value;
        });
        return (account) =>
          cacheRead(() =>
            pageInteractions.saveYoutubeShortFromFeed({
              url,
              saveType,
              ...account,
            }),
          );
      },
      finish: answerFeedReceipt,
    }),
    saveFacebookReelFromFeed: pageWrite({
      check: (scope, params) => {
        const input = readFeedSave(scope, params);
        return (account) =>
          cacheRead(() =>
            pageInteractions.saveFacebookReelFromFeed({ ...input, ...account }),
          ).pipe(Effect.map((entity) => ({ url: input.url, entity })));
      },
      finish: (scope, { url, entity }) =>
        answer(scope, limitSavedEntity(entity, url)),
    }),
    getContentInfoByExternalId: pageAccountRead({
      check: (scope, params) => {
        const lookup = readLibraryLookup(scope, params);
        return () =>
          cacheRead((signal) =>
            withRpcSignal(pageInteractions, signal).getContentInfoByExternalId(
              lookup,
            ),
          );
      },
      // Only an item of the page's own site is reported.
      finish: (scope, { page }) =>
        answer(
          scope,
          page && isEntityOfPage(page, scope.pageUrl)
            ? { page: limitSavedEntity(page), unsaved: false }
            : { page: null, unsaved: true },
        ),
    }),
  };

  return {
    pageInteractions: toModule(pageInteractionsModule),
    imageSupport: toModule({
      uploadImage: pageWrite({
        check: (scope, params) => {
          const request = requireObject(params, "params");
          const id = requireString(request.id, "id");
          const { bytes, mimeType } = request;
          if (
            request.isReference !== true ||
            typeof bytes !== "string" ||
            bytes.length > MAX_IMAGE_BASE64_LENGTH ||
            typeof mimeType !== "string" ||
            !mimeType.startsWith("image/")
          ) {
            reject("this image");
          }
          // Only a new image with an id this view handed out for this
          // page; an existing image is never written from a page.
          if (
            globalLogic.state.contentEntities[id] != null ||
            !canCreateWithId(scope, id, "image")
          ) {
            reject("an image id this page was not given");
          }
          if (!scopeAccess.isCurrentScope(scope)) {
            reject("the page changed");
          }
          reserveCreationId(scope, id, "image");
          return (account) =>
            cacheRead(() =>
              bgModules.imageSupport.uploadImage({
                ...account,
                id,
                bytes,
                mimeType,
                isReference: true,
                ...(request.skipContentEntitySave === true
                  ? { skipContentEntitySave: true }
                  : {}),
                ...(typeof request.fileName === "string"
                  ? { fileName: request.fileName.slice(0, 256) }
                  : {}),
                ...(typeof request.description === "string"
                  ? { description: request.description.slice(0, 4096) }
                  : {}),
                ...(typeof request.originalUrl === "string"
                  ? { originalUrl: request.originalUrl.slice(0, 2048) }
                  : {}),
                sourceUrl: scope.pageUrl,
                sourceTitle: scope.title,
              }),
            ).pipe(Effect.map((result) => ({ id, result })));
        },
        finish: (scope, { id, result }) => {
          scope.pendingCreationIds.delete(id);
          scope.uploadedImageIds.add(id);
          return answer(scope, {
            success: result.success,
            entity: { id: result.entity?.id, type: "image" },
            userId: result.userId,
          });
        },
      }),
    }),
    // Onboarding progress is account state: the sidebar view records
    // what it saw happen (highlights saved through the bridge) and
    // ignores what the page claims.
    onboarding: toModule({
      trackAnnotationSave: async () => null,
      completeSubsteps: async () => null,
      trackAction: async () => null,
      trackSummarizeStart: async () => null,
    }),
    settings: createScopedSettingsModule({
      bgModules,
      globalLogic,
      requireScope: () => scopeAccess.requireScope(),
      getPageUserId: () => deps.getPageUserId(),
      answer,
    }),
    youtubeTranscripts: toModule({
      fetchTranscript: pageCall({
        check: (scope, videoId, language) => {
          if (
            getSiteButtonSite(scope.pageUrl) !== "youtube" ||
            typeof videoId !== "string" ||
            videoId !== extractYoutubeIdFromUrl(scope.pageUrl) ||
            typeof language !== "string" ||
            language.length > 16
          ) {
            reject("a transcript of another video");
          }
          return () =>
            cacheRead((signal) =>
              withRpcSignal(
                bgModules.youtubeTranscripts,
                signal,
              ).fetchTranscript(videoId, language),
            );
        },
        finish: (scope, sent) => answer(scope, sent),
      }),
      // The rate applies in the page's own player; this view has none.
      setPagePlaybackRate: async (rate: unknown) => {
        if (typeof rate !== "number" || !Number.isFinite(rate)) {
          reject("this playback rate");
        }
      },
    }),
  } satisfies Record<keyof typeof PAGE_HELPER_ALLOWED_CALLS, RegisteredModule>;
}

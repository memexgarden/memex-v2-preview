import { Effect } from "effect";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import {
  PAGE_HELPER_ALLOWED_CALLS,
  type PageHelperAllowedModule,
  MOBILE_PAGE_CONTENT_MAX_LENGTH,
} from "@/features/mobile-browser/page-bridge/protocol";
import type { RegisteredModule } from "@/features/web-extension-rpc";
import type { OptionsContextType } from "@/options-script/types";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/save-insufficient-credits-error";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/cloud-functions/types";
import {
  getContentEntityReferenceIds,
  type AnnotationEntity,
  type ContentEntity,
} from "@app/common/features/page-interactions/types";
import { PROTOCOL_PATTERN } from "@app/common/utils/url-utils/normalize";
import { extractYoutubeIdFromUrl } from "@app/common/utils/url-utils/youtube-url";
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
  type ResolvedMobileSidebarPageScope,
} from "./page-scope";
import { saveScopedAnnotation } from "../utils/page-bridge/scoped-annotation-save";
import { createScopedSettingsModule } from "./scoped-settings-module";
import { saveYoutubeShortFromFeedEffect } from "./scoped-youtube-shorts-save";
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

type GlobalLogic = OptionsContextType["globalLogic"];

/** Longest page HTML the sidebar view takes from the page, in characters. */
export const MAX_PAGE_HTML_LENGTH = MOBILE_PAGE_CONTENT_MAX_LENGTH;
/** Largest image the page may upload, as base64 characters. */
const MAX_IMAGE_BASE64_LENGTH = 7_000_000;
/** Most unused ids `generateContentId` keeps per document. */
const MAX_MINTED_IDS = 500;

export interface PageHelperScopeAccess {
  /**
   * The resolved scope of the document current when the call came in.
   * Waits a bounded time while it resolves; rejects when the document
   * changes or the time runs out, never with a later document's scope.
   */
  requireScope(): Promise<ResolvedMobileSidebarPageScope>;
  /** False once the app reported another document or URL. */
  isCurrentScope(scope: ResolvedMobileSidebarPageScope): boolean;
  /** The page reports a save that may have saved the page itself. */
  onPageSaveSettled(scope: ResolvedMobileSidebarPageScope): void;
}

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

  const pageInteractionsModule = {
    saveAnnotationWithRelationships: (params: unknown) =>
      saveScopedAnnotation(
        {
          globalLogic,
          pageInteractions,
          onboarding: bgModules.onboarding,
          scopeAccess,
          requireCredits,
          answer,
          reportError,
        },
        params,
      ),
    updateSelector: async (params: unknown) => {
      const scope = await scopeAccess.requireScope();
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
      await pageInteractions.updateSelector({
        selector: withoutFields(selector, ["user_id", "tag_ids"]) as never,
      });
      return answer(scope, undefined);
    },
    deleteSelector: async (params: unknown) => {
      const scope = await scopeAccess.requireScope();
      const selectorContentId = requireString(
        requireObject(params, "params").selectorContentId,
        "selectorContentId",
      );
      if (!getAuthorizedSelectorIds(scope).has(selectorContentId)) {
        reject("this highlight");
      }
      await pageInteractions.deleteSelector({ selectorContentId });
      globalLogic.removeViewerSelectorFromCache(selectorContentId);
      return answer(scope, undefined);
    },
    deleteAnnotation: async (params: unknown) => {
      const scope = await scopeAccess.requireScope();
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
      if (!referenceIds.every((id) => pageIds.has(id) || selectorIds.has(id))) {
        reject("a note that refers to other items");
      }
      await pageInteractions.deleteAnnotation({ annotationContentId });
      // Drops the note and its references from the cache only.
      globalLogic.removeViewerSelectorFromCache(annotationContentId);
      return answer(scope, undefined);
    },
    generateContentId: async () => {
      const scope = await scopeAccess.requireScope();
      const id = await pageInteractions.generateContentId();
      if (scope.mintedIds.size >= MAX_MINTED_IDS) {
        const [oldestId] = scope.mintedIds;
        scope.mintedIds.delete(oldestId);
      }
      scope.mintedIds.add(id);
      return answer(scope, id);
    },
    getUserProfilesByIds: async (params: unknown) => {
      const scope = await scopeAccess.requireScope();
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
      return answer(
        scope,
        await pageInteractions.getUserProfilesByIds({ userIds }),
      );
    },
    saveContentEntity: async (params: unknown) => {
      const scope = await scopeAccess.requireScope();
      const request = requireObject(params, "params");
      const data = sanitizeSaveData(request.data, scope.pageUrl, "url-save");
      requireCredits();
      const result = await pageInteractions.saveContentEntity({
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
      } as SaveContentItemInput);
      scopeAccess.onPageSaveSettled(scope);
      return answer(scope, limitSaveContentResult(result, data.url));
    },
    createPageFromData: async (params: unknown) => {
      const scope = await scopeAccess.requireScope();
      const request = requireObject(params, "params");
      const data = sanitizeSaveData(request.data, scope.pageUrl, "page-data");
      const html = boundedHtml(request.html);
      requireCredits();
      const entity = await pageInteractions.createPageFromData({
        data: data as Partial<ContentEntity> & { url: string },
        ...(html ? { html } : {}),
      });
      scopeAccess.onPageSaveSettled(scope);
      return answer(scope, limitSavedEntity(entity, data.url));
    },
    saveTikTokFromFeed: async (params: unknown) => {
      const scope = await scopeAccess.requireScope();
      const request = requireObject(params, "params");
      if (!isSameSiteUrl(request.url, scope.pageUrl)) {
        reject("the URL is not of this site");
      }
      const saveType = requireString(request.saveType, "saveType");
      requireCredits();
      const receipt = await pageInteractions.saveTikTokFromFeed({
        url: request.url,
        saveType: saveType as never,
      });
      return answer(scope, {
        ok: true,
        processingRequestId: receipt.processingRequestId,
      });
    },
    saveYoutubeShortFromFeed: (params: unknown) =>
      Effect.runPromise(
        saveYoutubeShortFromFeedEffect(
          {
            pageInteractions,
            requireScope: () => scopeAccess.requireScope(),
            requireCredits,
            answer,
          },
          params,
        ),
      ),
    saveFacebookReelFromFeed: async (params: unknown) => {
      const scope = await scopeAccess.requireScope();
      const request = requireObject(params, "params");
      if (!isSameSiteUrl(request.url, scope.pageUrl)) {
        reject("the URL is not of this site");
      }
      const saveType = requireString(request.saveType, "saveType");
      requireCredits();
      const entity = await pageInteractions.saveFacebookReelFromFeed({
        url: request.url,
        saveType: saveType as never,
      });
      return answer(scope, limitSavedEntity(entity, request.url));
    },
    getContentInfoByExternalId: async (params: unknown) => {
      const scope = await scopeAccess.requireScope();
      const request = requireObject(params, "params");
      const externalId = requireString(request.externalId, "externalId");
      let lookup: { externalId: string; normalizedUrl?: string };
      if (request.normalizedUrl != null) {
        const normalizedUrl = requireString(
          request.normalizedUrl,
          "normalizedUrl",
        );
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
        lookup = { externalId: identity.externalId, normalizedUrl };
      } else if (isOwnSiteExternalId(externalId, scope.pageUrl)) {
        lookup = { externalId };
      } else {
        reject("an item of another site");
      }
      const info = await pageInteractions.getContentInfoByExternalId(lookup);
      // Only an item of the page's own site is reported.
      return answer(
        scope,
        info.page && isEntityOfPage(info.page, scope.pageUrl)
          ? { page: limitSavedEntity(info.page), unsaved: false }
          : { page: null, unsaved: true },
      );
    },
  };

  return {
    pageInteractions: toModule(pageInteractionsModule),
    imageSupport: toModule({
      uploadImage: async (params: unknown) => {
        const scope = await scopeAccess.requireScope();
        const request = requireObject(params, "params");
        const id = requireString(request.id, "id");
        if (
          request.isReference !== true ||
          typeof request.bytes !== "string" ||
          request.bytes.length > MAX_IMAGE_BASE64_LENGTH ||
          typeof request.mimeType !== "string" ||
          !request.mimeType.startsWith("image/")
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
        const result = await bgModules.imageSupport.uploadImage({
          id,
          bytes: request.bytes,
          mimeType: request.mimeType,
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
        });
        scope.pendingCreationIds.delete(id);
        scope.uploadedImageIds.add(id);
        return answer(scope, {
          success: result.success,
          entity: { id: result.entity?.id, type: "image" },
        });
      },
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
      answer,
    }),
    youtubeTranscripts: toModule({
      fetchTranscript: async (videoId: unknown, language: unknown) => {
        const scope = await scopeAccess.requireScope();
        if (
          getSiteButtonSite(scope.pageUrl) !== "youtube" ||
          typeof videoId !== "string" ||
          videoId !== extractYoutubeIdFromUrl(scope.pageUrl) ||
          typeof language !== "string" ||
          language.length > 16
        ) {
          reject("a transcript of another video");
        }
        return answer(
          scope,
          await bgModules.youtubeTranscripts.fetchTranscript(videoId, language),
        );
      },
      // The rate applies in the page's own player; this view has none.
      setPagePlaybackRate: async (rate: unknown) => {
        if (typeof rate !== "number" || !Number.isFinite(rate)) {
          reject("this playback rate");
        }
      },
    }),
  } satisfies Record<keyof typeof PAGE_HELPER_ALLOWED_CALLS, RegisteredModule>;
}

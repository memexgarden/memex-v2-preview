import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import {
  detectContentType,
  getContentIdForUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import type {
  ContentEntity,
  ContentType,
  PageEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import { isUnsupportedFacebookStoryUrl } from "@app/common/features/social-media/utils/facebook-url";
import { getTikTokVideoIdFromUrl } from "@app/common/features/social-media/utils/tiktok-url";
import {
  isAccountChangedError,
  readAccountAccessToken,
} from "@/features/core/utils/require-current-account";
import type { PageContent } from "../types";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";
import { resolveClientContentEntityId } from "./resolve-client-content-entity-id";
import { normalizeSaveContentOutputForClient } from "./save-content-output";
import { publishSaveEvents } from "./save-outbox";

type PageData = Partial<PageEntity | SubstackPostEntity>;
type SaveOptions = { waitForEnrichment?: boolean };

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });
const trySync = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

/** Returns the page of the account, or saves the page of the tab for it. */
function getOrCreatePage(
  ctx: OperationContext,
  params: SaveOptions & { url: string; tabId: number; userId: string },
): Effect.Effect<ContentEntity, unknown> {
  const { url, tabId, userId, waitForEnrichment } = params;
  const signal = ctx.getRunSignal();
  const { auth, cloudFunctions, logger, pageInteractions } = ctx.deps.services;
  const storage = ctx.deps.storage.pageInteractions;
  return Effect.gen(function* () {
    const { detectedType, externalId } = yield* trySync(() => {
      if (isUnsupportedFacebookStoryUrl(url)) {
        throw new Error("Facebook Stories are not supported at this point");
      }
      const detectedType = detectContentType(url);
      if (detectedType === "tiktok" && !getTikTokVideoIdFromUrl(url)) {
        throw new Error("Only TikTok video URLs are supported");
      }
      return { detectedType, externalId: getContentIdForUrl(url) };
    });

    const readOptions = { user_id: userId, includeFullText: false };
    const existingEntity = yield* tryAsync(() =>
      detectedType === "web" || detectedType === "substack"
        ? storage.findContentInUserLibraryByExternalId(externalId, readOptions)
        : storage.findPageEntityByExternalId(externalId, readOptions),
    );
    if (existingEntity) {
      yield* tryAsync(() => requireCurrentUserId(ctx.deps, userId));
      return yield* trySync(() =>
        normalizeContentEntityForClient(existingEntity),
      );
    }

    let pageData: PageData = {};
    let pageContent = {} as PageContent;
    if (detectedType !== "twitter" && detectedType !== "twitterProfile") {
      [pageData, pageContent] = yield* Effect.all(
        [
          pageInteractions.getPageEntityDataFromTab(tabId),
          pageInteractions.extractPageContentFromTabId(tabId),
        ],
        { concurrency: "unbounded" },
      );
    }
    const contentType =
      pageData.type === "substack" ? "substack" : detectedType;
    const contentEntityId = yield* resolveClientContentEntityId(ctx.deps, {
      contentType,
      externalId,
      requestedId: pageData.id,
      publicWebScope:
        contentType === "web" ? pageData.public_web_scope : undefined,
      userId,
    });
    const data = buildPageInput({
      contentEntityId,
      contentType,
      externalId,
      url,
      pageData,
      pageContent,
    });
    const shouldSkipFetchHydration =
      (contentType === "web" || contentType === "substack") &&
      (pageContent.cleanedHtml?.trim().length ?? 0) > 0;

    const accessToken = yield* readAccountAccessToken(auth, userId);
    return yield* Effect.gen(function* () {
      const result = yield* tryAsync(() =>
        cloudFunctions.callFunction(
          "save-content-entity",
          {
            data,
            waitForEnrichment,
            ...(shouldSkipFetchHydration && { skipFetchHydration: true }),
          },
          { accessToken },
        ),
      );
      const entity = yield* trySync(() =>
        normalizeSaveContentOutputForClient(result),
      );
      yield* publishSaveEvents({
        ctx,
        signal,
        userId,
        expectedUserId: userId,
        events: [
          { type: result.isNew ? "entityCreated" : "entityUpdated", entity },
        ],
      });
      return entity;
    }).pipe(
      Effect.mapError((error) => {
        if (isAccountChangedError(error)) return error;
        logger.error("Failed to save content entity via cloud function", {
          error,
        });
        return new Error(
          `Failed to save ${contentType} content: ${error instanceof Error ? error.message : String(error)}`,
        );
      }),
    );
  });
}

function buildPageInput({
  contentEntityId,
  contentType,
  externalId,
  url,
  pageData,
  pageContent,
}: {
  contentEntityId: string;
  contentType: ContentType;
  externalId: string;
  url: string;
  pageData: PageData;
  pageContent: PageContent;
}): Partial<ContentEntity> {
  let input: Partial<ContentEntity> = {};
  if (contentType === "twitter") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "twitter",
      tag_ids: [],
    };
  } else if (contentType === "twitterProfile") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "twitterProfile",
      url,
      tag_ids: [],
    };
  } else if (contentType === "youtubeChannel") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "youtubeChannel",
      url,
      tag_ids: [],
      created_at: pageData.created_at,
      updated_at: pageData.updated_at,
    };
  } else if (
    contentType === "linkedin" ||
    contentType === "linkedinProfile" ||
    contentType === "linkedinCompany" ||
    contentType === "rumble" ||
    contentType === "rumbleChannel"
  ) {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: contentType,
      url,
      tag_ids: [],
      created_at: pageData.created_at,
      updated_at: pageData.updated_at,
    } as Partial<ContentEntity>;
  } else if (contentType === "subreddit") {
    const subredditName = externalId.startsWith("subreddit:")
      ? externalId.replace(/^subreddit:/, "")
      : externalId;
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "subreddit",
      subreddit_name: subredditName,
      url,
      tag_ids: [],
    } as Partial<ContentEntity>;
  } else if (contentType === "reddit") {
    input = {
      ...pageData,
      id: contentEntityId,
      external_id: externalId,
      tag_ids: [],
    };
  } else if (contentType === "youtube" || contentType === "youtubeShorts") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: contentType,
      url,
      tag_ids: [],
      created_at: pageData.created_at,
      updated_at: pageData.updated_at,
    };
  } else if (contentType === "tiktok") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "tiktok",
      tag_ids: [],
    };
  } else if (contentType === "facebook") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "facebook",
      url,
      tag_ids: [],
    } as Partial<ContentEntity>;
  } else if (contentType === "instagram") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "instagram",
      url,
      tag_ids: [],
    } as Partial<ContentEntity>;
  } else if (contentType === "instagramProfile") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "instagramProfile",
      url,
      author_handle: externalId,
      tag_ids: [],
    } as Partial<ContentEntity>;
  } else if (contentType === "claude") {
    input = {
      ...pageData,
      id: contentEntityId,
      external_id: externalId,
      type: "claude",
      tag_ids: pageData.tag_ids ?? [],
      ...(pageContent.cleanedHtml != null && {
        html: pageContent.cleanedHtml,
      }),
    } as Partial<ContentEntity>;
  } else if (contentType === "web" || contentType === "substack") {
    input = {
      ...pageData,
      id: contentEntityId,
      external_id: externalId,
      type: contentType,
      tag_ids: pageData.tag_ids ?? [],
      ...(pageContent.cleanedHtml != null && {
        html: pageContent.cleanedHtml,
      }),
    };
  }
  return input;
}

export function saveCurrentPage(
  ctx: OperationContext,
  options?: SaveOptions & { expectedUserId?: string },
): Promise<ContentEntity> {
  return runBoundaryEffect(
    saveCurrentPageEffect(ctx, options, options?.expectedUserId),
  );
}

/** Saves the page of the calling tab for the account that starts the save. */
export function saveCurrentPageEffect(
  ctx: OperationContext,
  options?: SaveOptions,
  expectedUserId?: string,
): Effect.Effect<ContentEntity, unknown> {
  return Effect.gen(function* () {
    const tabId = ctx.getCallingTabId();
    if (tabId == null) {
      return yield* Effect.fail(new Error("Tab ID is required"));
    }
    const userId = yield* tryAsync(() =>
      requireCurrentUserId(ctx.deps, expectedUserId),
    );
    const { url } = yield* tryAsync(() => ctx.deps.browser.getTab(tabId));
    if (!url) {
      return yield* Effect.fail(
        new Error("Could not determine the requesting tab URL"),
      );
    }
    return yield* getOrCreatePage(ctx, {
      url,
      tabId,
      userId,
      waitForEnrichment: options?.waitForEnrichment,
    });
  });
}

import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import {
  detectContentType,
  getContentIdForUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import type {
  ContentEntity,
  PageEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { isUnsupportedFacebookStoryUrl } from "@app/common/features/social-media/utils/facebook-url";
import { getTikTokVideoIdFromUrl } from "@app/common/features/social-media/utils/tiktok-url";
import type { PageContent } from "../types";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";
import { resolveClientContentEntityId } from "./resolve-client-content-entity-id";
import { normalizeSaveContentOutputForClient } from "./save-content-output";

async function getOrCreatePage(
  ctx: OperationContext,
  url: string,
  tabId?: number,
  options?: { waitForEnrichment?: boolean; initialTagIds?: string[] },
): Promise<ContentEntity> {
  const userId = await requireCurrentUserId(ctx.deps);
  if (isUnsupportedFacebookStoryUrl(url)) {
    throw new Error("Facebook Stories are not supported at this point");
  }
  let contentType = detectContentType(url);
  if (contentType === "tiktok" && !getTikTokVideoIdFromUrl(url)) {
    throw new Error("Only TikTok video URLs are supported");
  }
  const externalId = getContentIdForUrl(url);

  const existingEntity =
    contentType === "web" || contentType === "substack"
      ? await ctx.deps.storage.pageInteractions.findContentInUserLibraryByExternalId(
          externalId,
          { user_id: userId, includeFullText: false },
        )
      : await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          externalId,
          { user_id: userId, includeFullText: false },
        );

  if (existingEntity) {
    return normalizeContentEntityForClient(existingEntity);
  }

  let pageData: Partial<PageEntity | SubstackPostEntity> = {};
  let pageContent = {} as PageContent;
  if (contentType !== "twitter" && contentType !== "twitterProfile") {
    const [resolvedPageData, resolvedPageContent] = await Promise.all([
      tabId
        ? ctx.deps.services.pageInteractions.getPageEntityDataFromTab(tabId)
        : Promise.resolve<Partial<PageEntity | SubstackPostEntity>>({
            id: generateUUID(),
          }),
      tabId
        ? ctx.deps.services.pageInteractions.extractPageContentFromTabId(tabId)
        : Promise.resolve({} as PageContent),
    ]);
    pageData = resolvedPageData;
    pageContent = resolvedPageContent;
  }
  if (pageData.type === "substack") {
    contentType = "substack";
  }

  let input: Partial<ContentEntity> = {};
  const contentEntityId = await runBoundaryEffect(
    resolveClientContentEntityId(ctx.deps, {
      contentType,
      externalId,
      requestedId: pageData.id,
      publicWebScope:
        contentType === "web" ? pageData.public_web_scope : undefined,
    }),
  );

  if (contentType === "twitter") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "twitter",
      tag_ids: options?.initialTagIds ?? [],
    };
  } else if (contentType === "twitterProfile") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "twitterProfile",
      url,
      tag_ids: options?.initialTagIds ?? [],
    };
  } else if (contentType === "youtubeChannel") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "youtubeChannel",
      url,
      tag_ids: options?.initialTagIds ?? [],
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
      tag_ids: options?.initialTagIds ?? [],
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
      tag_ids: options?.initialTagIds ?? [],
    } as Partial<ContentEntity>;
  } else if (contentType === "reddit") {
    input = {
      ...pageData,
      id: contentEntityId,
      external_id: externalId,
      tag_ids: options?.initialTagIds ?? [],
    };
  } else if (contentType === "youtube" || contentType === "youtubeShorts") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: contentType,
      url,
      tag_ids: options?.initialTagIds ?? [],
      created_at: pageData.created_at,
      updated_at: pageData.updated_at,
    };
  } else if (contentType === "tiktok") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "tiktok",
      tag_ids: options?.initialTagIds ?? [],
    };
  } else if (contentType === "facebook") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "facebook",
      url,
      tag_ids: options?.initialTagIds ?? [],
    } as Partial<ContentEntity>;
  } else if (contentType === "instagram") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "instagram",
      url,
      tag_ids: options?.initialTagIds ?? [],
    } as Partial<ContentEntity>;
  } else if (contentType === "instagramProfile") {
    input = {
      id: contentEntityId,
      external_id: externalId,
      type: "instagramProfile",
      url,
      author_handle: externalId,
      tag_ids: options?.initialTagIds ?? [],
    } as Partial<ContentEntity>;
  } else if (contentType === "claude") {
    input = {
      ...pageData,
      id: contentEntityId,
      external_id: externalId,
      type: "claude",
      tag_ids: options?.initialTagIds ?? pageData.tag_ids ?? [],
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
      tag_ids: options?.initialTagIds ?? pageData.tag_ids ?? [],
      ...(pageContent.cleanedHtml != null && {
        html: pageContent.cleanedHtml,
      }),
    };
  }

  try {
    const shouldSkipFetchHydration =
      (contentType === "web" || contentType === "substack") &&
      (pageContent.cleanedHtml?.trim().length ?? 0) > 0;
    const result = await ctx.deps.services.cloudFunctions.callFunction(
      "save-content-entity",
      {
        data: input as Partial<ContentEntity>,
        waitForEnrichment: options?.waitForEnrichment,
        ...(shouldSkipFetchHydration && {
          skipFetchHydration: true,
        }),
      },
    );
    const normalizedResult = normalizeSaveContentOutputForClient(result);

    // Step 4: Emit event for UI reactivity
    if (result.isNew) {
      ctx.events.emitDetached({
        type: "entityCreated",
        entity: normalizedResult,
      });
    } else {
      ctx.events.emitDetached({
        type: "entityUpdated",
        entity: normalizedResult,
      });
    }

    return normalizedResult;
  } catch (error) {
    ctx.deps.services.logger.error(
      "Failed to save content entity via cloud function",
      { error },
    );
    throw new Error(
      `Failed to save ${contentType} content: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function saveCurrentPage(
  ctx: OperationContext,
  options?: { waitForEnrichment?: boolean },
) {
  const tabId = ctx.getCallingTabId();
  if (tabId == null) {
    throw new Error("Tab ID is required");
  }
  const tab = await ctx.deps.browser.getTab(tabId);
  const url = tab.url;
  if (!url) {
    throw new Error("Could not determine the requesting tab URL");
  }
  const entity = await getOrCreatePage(ctx, url, tabId, options);
  return entity;
}

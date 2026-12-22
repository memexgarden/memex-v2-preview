import {
  detectContentType,
  getContentIdForUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import { classifyPublicWebContent } from "@app/common/features/core/utils/content/public-web-detection";
import type {
  ContentEntity,
  FailedUrlInboxEntry,
  PageEntity,
  RedditContentEntity,
  SubredditContentEntity,
  SubstackPostEntity,
  TweetContentEntity,
  TwitterProfileContentEntity,
  YoutubeChannelContentEntity,
} from "@app/common/features/page-interactions/types";
import { isUnsupportedFacebookStoryUrl } from "@app/common/features/social-media/utils/facebook-url";
import { getTikTokVideoIdFromUrl } from "@app/common/features/social-media/utils/tiktok-url";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { OperationContext } from "./operation-context";
import { maybePersistClosedTabSaveFailure } from "./persist-closed-tab-save-failure";
import { requireCurrentUserId } from "./require-current-user-id";
import { resolveClientContentEntityId } from "./resolve-client-content-entity-id";
import { normalizeSaveContentOutputForClient } from "./save-content-output";
import { savePageData } from "./save-page-data";

export async function createPageFromData(
  ctx: OperationContext,
  {
    data,
    html,
    failureFallbackSource,
    skipFetchHydration,
  }: {
    data: Partial<ContentEntity> & { url: string };
    html?: string;
    failureFallbackSource?: FailedUrlInboxEntry["source"];
    skipFetchHydration?: boolean;
  },
): Promise<ContentEntity> {
  const url = data.url;
  if (typeof url !== "string" || !url.trim()) {
    throw new Error("A page URL is required");
  }
  try {
    const userId = await requireCurrentUserId(ctx.deps);
    if (isUnsupportedFacebookStoryUrl(url)) {
      throw new Error("Facebook Stories are not supported at this point");
    }
    const contentType = detectContentType(url);
    if (contentType === "tiktok" && !getTikTokVideoIdFromUrl(url)) {
      throw new Error("Only TikTok video URLs are supported");
    }
    const contentId = getContentIdForUrl(url);

    if (contentType === "twitter") {
      const existingEntity =
        await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          contentId,
          { user_id: userId },
        );
      if (existingEntity) {
        return existingEntity;
      }

      const twitterData = data as TweetContentEntity;
      const result = await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        {
          data: {
            ...twitterData,
            id: await resolveClientContentEntityId(ctx.deps, {
              contentType: "twitter",
              externalId: contentId,
              requestedId: twitterData.id,
            }),
            external_id: contentId,
            user_id: twitterData.user_id || "",
            type: "twitter",
            tag_ids: twitterData.tag_ids || [],
            created_at: Date.now(),
            updated_at: Date.now(),
          } as TweetContentEntity,
        },
      );
      const entity = normalizeSaveContentOutputForClient(result);

      ctx.events.emitDetached({ type: "entityCreated", entity });
      return entity;
    }

    if (contentType === "twitterProfile") {
      const existingEntity =
        await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          contentId,
          { user_id: userId },
        );
      if (existingEntity) {
        return existingEntity;
      }

      const twitterProfileData = data as Partial<TwitterProfileContentEntity>;
      const result = await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        {
          data: {
            ...twitterProfileData,
            id: await resolveClientContentEntityId(ctx.deps, {
              contentType: "twitterProfile",
              externalId: contentId,
              requestedId: twitterProfileData.id,
            }),
            external_id: contentId,
            url,
            user_id: twitterProfileData.user_id || "",
            type: "twitterProfile",
            tag_ids: twitterProfileData.tag_ids || [],
            created_at: Date.now(),
            updated_at: Date.now(),
          } as TwitterProfileContentEntity,
        },
      );
      const entity = normalizeContentEntityForClient(result.entity);

      ctx.events.emitDetached({ type: "entityCreated", entity });
      return entity;
    }

    if (contentType === "youtubeChannel") {
      const existingEntity =
        await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          contentId,
          { user_id: userId },
        );
      if (existingEntity) {
        return existingEntity;
      }

      const youtubeChannelData = data as Partial<YoutubeChannelContentEntity>;
      const result = await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        {
          data: {
            ...youtubeChannelData,
            id: await resolveClientContentEntityId(ctx.deps, {
              contentType: "youtubeChannel",
              externalId: contentId,
              requestedId: youtubeChannelData.id,
            }),
            external_id: contentId,
            url,
            user_id: youtubeChannelData.user_id || "",
            type: "youtubeChannel",
            tag_ids: youtubeChannelData.tag_ids || [],
            created_at: Date.now(),
            updated_at: Date.now(),
          } as YoutubeChannelContentEntity,
        },
      );
      const entity = normalizeContentEntityForClient(result.entity);

      ctx.events.emitDetached({ type: "entityCreated", entity });
      return entity;
    }

    if (contentType === "subreddit") {
      const existingEntity =
        await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          contentId,
          { user_id: userId },
        );
      if (existingEntity) {
        return existingEntity;
      }

      const subredditData = data as Partial<SubredditContentEntity>;
      const subredditName = contentId.startsWith("subreddit:")
        ? contentId.replace(/^subreddit:/, "")
        : contentId;
      const result = await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        {
          data: {
            ...subredditData,
            id: await resolveClientContentEntityId(ctx.deps, {
              contentType: "subreddit",
              externalId: contentId,
              requestedId: subredditData.id,
            }),
            external_id: contentId,
            url,
            user_id: subredditData.user_id || "",
            type: "subreddit",
            subreddit_name: subredditData.subreddit_name ?? subredditName,
            tag_ids: subredditData.tag_ids || [],
            created_at: Date.now(),
            updated_at: Date.now(),
          } as SubredditContentEntity,
        },
      );
      const entity = normalizeContentEntityForClient(result.entity);

      ctx.events.emitDetached({ type: "entityCreated", entity });
      return entity;
    }

    if (contentType === "tiktok") {
      const existingEntity =
        await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          contentId,
          { user_id: userId },
        );
      if (existingEntity) {
        return existingEntity;
      }

      const result = await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        {
          data: {
            id: await resolveClientContentEntityId(ctx.deps, {
              contentType: "tiktok",
              externalId: contentId,
              requestedId: (data as { id?: string }).id,
            }),
            external_id: contentId,
            user_id: (data as ContentEntity).user_id || "",
            type: "tiktok",
            tag_ids: (data as ContentEntity).tag_ids || [],
            created_at: Date.now(),
            updated_at: Date.now(),
          } as ContentEntity,
        },
      );
      const entity = normalizeContentEntityForClient(result.entity);

      ctx.events.emitDetached({ type: "entityCreated", entity });
      return entity;
    }

    if (contentType === "reddit") {
      const existingEntity =
        await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          contentId,
          { user_id: userId },
        );
      if (existingEntity) {
        return existingEntity;
      }

      const redditData = data as RedditContentEntity;
      const result = await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        {
          data: {
            ...redditData,
            id: await resolveClientContentEntityId(ctx.deps, {
              contentType: "reddit",
              externalId: contentId,
              requestedId: redditData.id,
            }),
            external_id: contentId,
            url,
            user_id: redditData.user_id || "",
            type: "reddit",
            tag_ids: redditData.tag_ids || [],
            created_at: Date.now(),
            updated_at: Date.now(),
          } as RedditContentEntity,
        },
      );
      const entity = normalizeContentEntityForClient(result.entity);

      ctx.events.emitDetached({ type: "entityCreated", entity });
      return entity;
    }

    if (contentType === "facebook") {
      const existingEntity =
        await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          contentId,
          { user_id: userId },
        );
      if (existingEntity) {
        return existingEntity;
      }

      const result = await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        {
          data: {
            id: await resolveClientContentEntityId(ctx.deps, {
              contentType: "facebook",
              externalId: contentId,
              requestedId: (data as { id?: string }).id,
            }),
            external_id: contentId,
            user_id: (data as ContentEntity).user_id || "",
            type: "facebook",
            url,
            tag_ids: (data as ContentEntity).tag_ids || [],
            created_at: Date.now(),
            updated_at: Date.now(),
          } as ContentEntity,
        },
      );
      const entity = normalizeContentEntityForClient(result.entity);

      ctx.events.emitDetached({ type: "entityCreated", entity });
      return entity;
    }

    if (
      contentType === "instagram" ||
      contentType === "instagramProfile" ||
      contentType === "linkedin" ||
      contentType === "linkedinProfile" ||
      contentType === "linkedinCompany" ||
      contentType === "rumble" ||
      contentType === "rumbleChannel"
    ) {
      const existingEntity =
        await ctx.deps.storage.pageInteractions.findPageEntityByExternalId(
          contentId,
          { user_id: userId },
        );
      if (existingEntity) {
        return existingEntity;
      }

      const result = await ctx.deps.services.cloudFunctions.callFunction(
        "save-content-entity",
        {
          data: {
            ...data,
            id: await resolveClientContentEntityId(ctx.deps, {
              contentType,
              externalId: contentId,
              requestedId: data.id,
            }),
            external_id: contentId,
            url,
            user_id: data.user_id || "",
            type: contentType,
            tag_ids: data.tag_ids || [],
            created_at: Date.now(),
            updated_at: Date.now(),
          } as ContentEntity,
        },
      );
      const entity = normalizeSaveContentOutputForClient(result);

      ctx.events.emitDetached({ type: "entityCreated", entity });
      return entity;
    }

    const publicWebDetection =
      contentType === "web" &&
      (data as Partial<ContentEntity>).type !== "substack" &&
      !(data as Partial<PageEntity>).public_web_scope &&
      html?.trim()
        ? classifyPublicWebContent({ pageUrl: url, html })
        : null;
    const pageLikeContentType =
      (data as Partial<ContentEntity>).type === "substack" ||
      contentType === "substack"
        ? "substack"
        : "web";

    const pageData = {
      ...data,
      user_id: (data as ContentEntity).user_id || "",
      type:
        contentType === "youtube" || contentType === "youtubeShorts"
          ? contentType
          : contentType === "claude"
            ? "claude"
            : pageLikeContentType,
      external_id: contentId,
      ...(publicWebDetection
        ? {
            public_web_scope: publicWebDetection.scope,
            public_web_detection_evidence: publicWebDetection.evidence,
          }
        : {}),
    } as unknown as PageEntity | SubstackPostEntity;

    pageData.id = await resolveClientContentEntityId(ctx.deps, {
      contentType: pageData.type,
      externalId: contentId,
      requestedId: pageData.id,
      publicWebScope: pageData.public_web_scope,
    });

    const pageEntity = await savePageData(
      ctx,
      {
        ...pageData,
        ...(html != null && { html }),
      },
      {
        skipFetchHydration:
          skipFetchHydration === true ||
          ((html?.trim().length ?? 0) > 0 &&
            (pageLikeContentType === "web" ||
              pageLikeContentType === "substack")),
      },
    );
    ctx.events.emitDetached({
      type: "entityCreated",
      entity: pageEntity,
    });

    return pageEntity;
  } catch (error) {
    await maybePersistClosedTabSaveFailure(ctx, {
      url,
      error,
      failureFallbackSource,
    });
    throw error;
  }
}

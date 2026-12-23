import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import type { SaveContentReceiptOutput } from "@app/common/features/page-interactions/handlers/types";
import type {
  FacebookReelSaveType,
  SpecialTagType,
  TikTokSaveType,
  YoutubeShortsSaveType,
} from "@app/common/features/content-tags/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  attachTagToContentWithRetry,
  type TagAttachContext,
} from "./attach-tag-to-content";
import { saveContentEntity } from "./save-content-operations";

async function saveSocialContentFromFeed(
  ctx: TagAttachContext,
  params: {
    url: string;
    saveType: SpecialTagType;
    responseMode: "receipt";
  },
): Promise<SaveContentReceiptOutput>;
async function saveSocialContentFromFeed(
  ctx: TagAttachContext,
  params: {
    url: string;
    saveType: SpecialTagType;
  },
): Promise<ContentEntity>;
async function saveSocialContentFromFeed(
  ctx: TagAttachContext,
  params: {
    url: string;
    saveType: SpecialTagType;
    responseMode?: "receipt";
  },
): Promise<ContentEntity | SaveContentReceiptOutput> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;

  if (!userId) {
    throw new Error("User ID is required");
  }

  const interactionTag =
    await ctx.deps.storage.pageInteractions.getOrCreateSpecialTagByType(
      userId,
      params.saveType,
    );

  if (params.responseMode === "receipt") {
    const receipt = await saveContentEntity(ctx, {
      data: { url: params.url },
      tag_ids: [interactionTag.id],
      responseMode: "receipt",
    });
    void ctx.recordTagUsage(interactionTag.id).catch((error) => {
      const reportedError =
        error instanceof Error ? error : new Error(String(error));
      ctx.deps.services.errorHandling.captureError(reportedError, {
        context: "page-interactions:receipt-save-tag-usage",
        errorClass: "yellow",
      });
    });
    return receipt;
  }

  const entity = await saveContentEntity(ctx, {
    data: {
      url: params.url,
    },
  });

  if (entity?.tag_ids?.includes(interactionTag.id)) {
    await ctx.recordTagUsage(interactionTag.id);
    return entity;
  }

  return attachTagToContentWithRetry(ctx, {
    userId,
    targetId: entity.id,
    savedId: (entity as ContentEntity & { contentEntityId?: string })
      .contentEntityId,
    url: params.url,
    externalId: entity.external_id ?? getContentIdForUrl(params.url),
    tagId: interactionTag.id,
    startSaveIfMissing: false,
  });
}

export async function saveTweetFromFeed(
  ctx: TagAttachContext,
  params: { url: string; saveType: "like" | "retweet" | "bookmark" },
): Promise<SaveContentReceiptOutput> {
  return saveSocialContentFromFeed(ctx, { ...params, responseMode: "receipt" });
}

export async function saveTikTokFromFeed(
  ctx: TagAttachContext,
  params: { url: string; saveType: TikTokSaveType },
): Promise<SaveContentReceiptOutput> {
  return saveSocialContentFromFeed(ctx, { ...params, responseMode: "receipt" });
}

export async function saveYoutubeShortFromFeed(
  ctx: TagAttachContext,
  params: { url: string; saveType: YoutubeShortsSaveType },
): Promise<SaveContentReceiptOutput> {
  return saveSocialContentFromFeed(ctx, { ...params, responseMode: "receipt" });
}

export async function saveFacebookReelFromFeed(
  ctx: TagAttachContext,
  params: { url: string; saveType: FacebookReelSaveType },
): Promise<ContentEntity> {
  return saveSocialContentFromFeed(ctx, params);
}

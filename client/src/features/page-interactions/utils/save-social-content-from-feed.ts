import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
  attachTagToContentEffect,
  type TagAttachContext,
} from "./attach-tag-to-content";
import { requireCurrentUserId } from "./require-current-user-id";
import {
  saveContentEntityEffect,
  saveContentReceiptEffect,
} from "./save-content-operations";
import { reportFailure } from "./save-outbox";

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** The account that starts the save, and its tag for this kind of save. */
function readSaveOwner(
  ctx: TagAttachContext,
  saveType: SpecialTagType,
  expectedUserId?: string,
) {
  return Effect.gen(function* () {
    const userId = yield* tryAsync(() =>
      requireCurrentUserId(ctx.deps, expectedUserId),
    );
    const tag = yield* tryAsync(() =>
      ctx.deps.storage.pageInteractions.getOrCreateSpecialTagByType(
        userId,
        saveType,
      ),
    );
    return { userId, tagId: tag.id };
  });
}

function saveReceiptFromFeed(
  ctx: TagAttachContext,
  {
    url,
    saveType,
    expectedUserId,
  }: { url: string; saveType: SpecialTagType; expectedUserId?: string },
): Promise<SaveContentReceiptOutput> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const { userId, tagId } = yield* readSaveOwner(
        ctx,
        saveType,
        expectedUserId,
      );
      const receipt = yield* saveContentReceiptEffect(
        ctx,
        { data: { url }, tag_ids: [tagId], responseMode: "receipt" },
        userId,
      );
      // The receipt does not wait for the tag usage.
      yield* Effect.forkDetach(
        ctx
          .recordTagUsage(tagId)
          .pipe(
            Effect.catch((error) =>
              Effect.sync(() =>
                reportFailure(
                  ctx.deps,
                  "page-interactions:receipt-save-tag-usage",
                  error,
                ),
              ),
            ),
          ),
        { startImmediately: true },
      );
      return receipt;
    }),
  );
}

export function saveTweetFromFeed(
  ctx: TagAttachContext,
  params: {
    url: string;
    saveType: "like" | "retweet" | "bookmark";
    expectedUserId?: string;
  },
): Promise<SaveContentReceiptOutput> {
  return saveReceiptFromFeed(ctx, params);
}

export function saveTikTokFromFeed(
  ctx: TagAttachContext,
  params: { url: string; saveType: TikTokSaveType; expectedUserId?: string },
): Promise<SaveContentReceiptOutput> {
  return saveReceiptFromFeed(ctx, params);
}

export function saveYoutubeShortFromFeed(
  ctx: TagAttachContext,
  params: {
    url: string;
    saveType: YoutubeShortsSaveType;
    expectedUserId?: string;
  },
): Promise<SaveContentReceiptOutput> {
  return saveReceiptFromFeed(ctx, params);
}

export function saveFacebookReelFromFeed(
  ctx: TagAttachContext,
  {
    url,
    saveType,
    expectedUserId,
  }: { url: string; saveType: FacebookReelSaveType; expectedUserId?: string },
): Promise<ContentEntity> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const { userId, tagId } = yield* readSaveOwner(
        ctx,
        saveType,
        expectedUserId,
      );
      const entity = yield* saveContentEntityEffect(ctx, {
        data: { url },
        expectedUserId: userId,
      });
      if (entity.tag_ids?.includes(tagId)) {
        yield* ctx.recordTagUsage(tagId);
        return entity;
      }
      return yield* attachTagToContentEffect(ctx, {
        userId,
        targetId: entity.id,
        savedId: (entity as ContentEntity & { contentEntityId?: string })
          .contentEntityId,
        url,
        externalId: entity.external_id ?? getContentIdForUrl(url),
        tagId,
        startSaveIfMissing: false,
      });
    }),
  );
}

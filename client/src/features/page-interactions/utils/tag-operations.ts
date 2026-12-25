import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { Effect } from "effect";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import {
  getSpecialTagTypeFromTag,
  getTagTypeFromTag,
} from "@app/common/features/content-tags/types";
import type {
  ContentEntity,
  ContentType,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  attachTagToContentEffect,
  type TagAttachContext,
} from "./attach-tag-to-content";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

const requireUserId = (ctx: OperationContext) =>
  request(() => requireCurrentUserId(ctx.deps));

const requireWritingUserId = (ctx: OperationContext) =>
  requireUserId(ctx).pipe(
    Effect.tap((userId) =>
      Effect.try({
        try: () => assertUserCanWrite(userId),
        catch: (error) => error,
      }),
    ),
  );

/**
 * Reads a tag after its write. The write is accepted, so a failed read is
 * reported but does not fail the operation: a retry would write again.
 * The storage gives no row for a failed request.
 */
function readWrittenTag(
  ctx: OperationContext,
  { tagId, userId }: { tagId: string; userId: string },
): Effect.Effect<TagEntity | undefined> {
  return request(() =>
    ctx.deps.storage.pageInteractions.getTagEntities([tagId], {
      user_id: userId,
    }),
  ).pipe(
    Effect.flatMap(([tag]): Effect.Effect<TagEntity | undefined, unknown> =>
      tag
        ? Effect.succeed(tag)
        : Effect.fail(new Error(`Written tag not found for id ${tagId}`)),
    ),
    Effect.catch((error) =>
      Effect.sync(() => {
        ctx.deps.services.errorHandling.captureError(error, {
          context: "page-interactions:read-written-tag",
          errorClass: "yellow",
        });
        return undefined;
      }),
    ),
  );
}

interface AddTagRelationshipParams {
  contentEntityId?: ContentEntity["id"];
  tagId?: TagEntity["id"];
  name?: TagEntity["name"];
  url?: string;
  externalId?: ContentEntity["external_id"];
  savedId?: string;
  contentType?: ContentType;
  startSaveIfMissing?: boolean;
}

export function addTagRelationship(
  ctx: TagAttachContext,
  params: AddTagRelationshipParams,
): Promise<void> {
  const { contentEntityId, tagId, name, url } = params;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* requireWritingUserId(ctx);
      if (!tagId) {
        return yield* Effect.fail(new Error("Tag ID is required"));
      }
      if (name) {
        const existingTags = yield* request(() =>
          ctx.deps.storage.pageInteractions.getTagEntities([tagId], {
            user_id: userId,
          }),
        );
        if (existingTags.length === 0) {
          yield* createTag(ctx, { id: tagId, tagName: name });
        }
      }
      if (!contentEntityId) {
        return yield* Effect.fail(new Error("Content entity ID is required"));
      }
      const startSaveIfMissing = params.startSaveIfMissing ?? true;
      yield* attachTagToContentEffect(ctx, {
        userId,
        targetId: contentEntityId,
        tagId,
        name,
        url:
          url ??
          (contentEntityId.includes("://") ? contentEntityId : undefined),
        externalId: params.externalId,
        savedId: params.savedId,
        contentType: params.contentType,
        startSaveIfMissing,
        retryIfTargetNotReady: startSaveIfMissing,
      });
    }),
  );
}

export function removeTagFromContentEntity(
  ctx: OperationContext,
  { contentId, tagId }: { contentId: string; tagId: string },
): Promise<void> {
  const { pageInteractions } = ctx.deps.storage;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* requireUserId(ctx);
      const contentEntityId = yield* request(() =>
        pageInteractions.findContentEntityId(contentId, { user_id: userId }),
      );
      if (!contentEntityId) {
        return yield* Effect.fail(
          new Error(`Content entity not found for content ${contentId}`),
        );
      }
      const entity = yield* request(() =>
        pageInteractions.removeTagFromContentEntity(contentEntityId, tagId, {
          user_id: userId,
        }),
      );
      ctx.events.emitDetached({ type: "entityUpdated", entity });
    }),
  );
}

function createTag(
  ctx: OperationContext,
  params: { id?: string; tagName: string },
): Effect.Effect<{ tagId: string }, unknown> {
  return Effect.gen(function* () {
    const userId = yield* requireWritingUserId(ctx);
    const now = Date.now();
    const { id: tagId } = yield* request(() =>
      ctx.deps.storage.pageInteractions.createTagEntity(
        {
          name: params.tagName,
          id: params.id?.trim() || generateUUID(),
          created_at: now,
          updated_at: now,
        },
        userId,
      ),
    );
    const createdTag = yield* readWrittenTag(ctx, { tagId, userId });
    if (createdTag) {
      ctx.events.emitDetached({
        type: "tagsStorageChanges",
        changes: {
          created: [{ id: tagId, data: createdTag, writePending: false }],
          updated: [],
          deleted: [],
        },
      });
    }
    return { tagId };
  });
}

export function createNewTag(
  ctx: OperationContext,
  params: { id?: string; tagName: string },
): Promise<{ tagId: string }> {
  return runBoundaryEffect(createTag(ctx, params));
}

export function renameTag(
  ctx: OperationContext,
  params: { tagId: string; name: string },
): Promise<void> {
  return runBoundaryEffect(
    requireUserId(ctx).pipe(
      Effect.flatMap((userId) =>
        request(() =>
          ctx.deps.storage.pageInteractions.updateTagEntity(
            params.tagId,
            { name: params.name },
            userId,
          ),
        ),
      ),
      Effect.asVoid,
    ),
  );
}

export function deleteTag(
  ctx: OperationContext,
  { tagId }: { tagId: string },
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* requireUserId(ctx);
      yield* request(() =>
        ctx.deps.storage.pageInteractions.deleteTagEntity(tagId, userId),
      );
      ctx.events.emitDetached({
        type: "tagsStorageChanges",
        changes: {
          created: [],
          updated: [],
          deleted: [
            { id: tagId, data: undefined as never, writePending: false },
          ],
        },
      });
    }),
  );
}

export function updateTag(
  ctx: OperationContext,
  {
    tagId,
    data,
  }: {
    tagId: string;
    data: Partial<Omit<TagEntity, "id" | "created_at">>;
  },
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* requireUserId(ctx);
      yield* request(() =>
        ctx.deps.storage.pageInteractions.updateTagEntity(tagId, data, userId),
      );
      const updatedTag = yield* readWrittenTag(ctx, { tagId, userId });
      if (updatedTag) {
        ctx.events.emitDetached({
          type: "tagsStorageChanges",
          changes: {
            created: [],
            updated: [{ id: tagId, data: updatedTag, writePending: false }],
            deleted: [],
          },
        });
      }
    }),
  );
}

export async function getTagEntities(
  ctx: OperationContext,
  {
    tag_ids,
  }: {
    tag_ids: string[];
  },
): Promise<TagEntity[]> {
  const userId = await requireCurrentUserId(ctx.deps);
  return ctx.deps.storage.pageInteractions.getTagEntities(tag_ids, {
    user_id: userId,
  });
}

/** A signed-out user has no tags. A session that cannot be read is a failure. */
export function getAllTagsSorted(ctx: OperationContext): Promise<TagEntity[]> {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      Effect.gen(function* () {
        const session = yield* request(() =>
          ctx.deps.services.auth.getCurrentSession(),
        );
        if (!session) return [];
        const userId = yield* requireUserId(ctx);
        const recentlyUsedTagIds = yield* request(() =>
          ctx.deps.recentlyUsedTagsStorage.getTagIds(),
        );
        const allTags = yield* request(() =>
          ctx.deps.storage.pageInteractions.getAllTagsSortedByLastUsed(
            { recentlyUsedTagIds },
            { user_id: userId },
          ),
        );
        return allTags.filter(
          (tag) =>
            tag.type !== "folder" &&
            getSpecialTagTypeFromTag(tag) == null &&
            getTagTypeFromTag(tag) == null,
        );
      }),
      signal,
    ),
  );
}

export async function generateTagId(ctx: OperationContext): Promise<string> {
  return ctx.deps.storage.pageInteractions.generateTagId();
}

export async function getAllTagEntities(
  ctx: OperationContext,
): Promise<TagEntity[]> {
  const userId = await requireCurrentUserId(ctx.deps);
  return ctx.deps.storage.pageInteractions.getAllTagEntities({
    user_id: userId,
  });
}

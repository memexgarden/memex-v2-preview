import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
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

/** A change is refused when another account than the expected one is signed in. */
interface AccountChange {
  expectedUserId?: string;
}

const requireUserId = (
  ctx: OperationContext,
  { expectedUserId }: AccountChange,
) => request(() => requireCurrentUserId(ctx.deps, expectedUserId));

const requireWritingUserId = (ctx: OperationContext, change: AccountChange) =>
  requireUserId(ctx, change).pipe(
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

interface AddTagRelationshipParams extends AccountChange {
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
): Promise<{ tagId: string }> {
  const { contentEntityId, tagId, name, url } = params;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* requireWritingUserId(ctx, params);
      if (!tagId) {
        return yield* Effect.fail(new Error("Tag ID is required"));
      }
      let storedTagId = tagId;
      if (name) {
        const existingTags = yield* request(() =>
          ctx.deps.storage.pageInteractions.getTagEntities([tagId], {
            user_id: userId,
          }),
        );
        if (existingTags.length === 0) {
          // The account can have the name already, with another ID.
          const stored = yield* createTag(ctx, {
            id: tagId,
            tagName: name,
            expectedUserId: userId,
          });
          storedTagId = stored.tagId;
        }
      }
      if (!contentEntityId) {
        return yield* Effect.fail(new Error("Content entity ID is required"));
      }
      const startSaveIfMissing = params.startSaveIfMissing ?? true;
      yield* attachTagToContentEffect(ctx, {
        userId,
        targetId: contentEntityId,
        tagId: storedTagId,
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
      return { tagId: storedTagId };
    }),
  );
}

export function removeTagFromContentEntity(
  ctx: OperationContext,
  params: { contentId: string; tagId: string } & AccountChange,
): Promise<void> {
  const { contentId, tagId } = params;
  const { pageInteractions } = ctx.deps.storage;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* requireUserId(ctx, params);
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
  params: { id?: string; tagName: string } & AccountChange,
): Effect.Effect<{ tagId: string }, unknown> {
  return Effect.gen(function* () {
    const userId = yield* requireWritingUserId(ctx, params);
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
  params: { id?: string; tagName: string } & AccountChange,
): Promise<{ tagId: string }> {
  return runBoundaryEffect(createTag(ctx, params));
}

export function renameTag(
  ctx: OperationContext,
  params: { tagId: string; name: string } & AccountChange,
): Promise<void> {
  return runBoundaryEffect(
    requireUserId(ctx, params).pipe(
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
  params: { tagId: string } & AccountChange,
): Promise<void> {
  const { tagId } = params;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* requireUserId(ctx, params);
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
  params: {
    tagId: string;
    data: Partial<Omit<TagEntity, "id" | "created_at">>;
  } & AccountChange,
): Promise<void> {
  const { tagId, data } = params;
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* requireUserId(ctx, params);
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

export function getTagEntities(
  ctx: OperationContext,
  {
    tag_ids,
  }: {
    tag_ids: string[];
  },
): Promise<TagEntity[]> {
  return readTags(ctx, (options) =>
    ctx.deps.storage.pageInteractions.getTagEntities(tag_ids, options),
  );
}

/** Reads for the signed-in user. The caller or a cleanup can stop it. */
function readTags(
  ctx: OperationContext,
  read: (options: {
    user_id: string;
    signal: AbortSignal;
  }) => Promise<TagEntity[]>,
): Promise<TagEntity[]> {
  return ctx.withRpcReadSignal((callSignal) =>
    runRpcRead(
      Effect.gen(function* () {
        const userId = yield* cacheRead(() => requireCurrentUserId(ctx.deps));
        return yield* cacheRead((signal) => read({ user_id: userId, signal }));
      }),
      callSignal,
    ),
  );
}

export async function generateTagId(ctx: OperationContext): Promise<string> {
  return ctx.deps.storage.pageInteractions.generateTagId();
}

export function getAllTagEntities(ctx: OperationContext): Promise<TagEntity[]> {
  return readTags(ctx, (options) =>
    ctx.deps.storage.pageInteractions.getAllTagEntities(options),
  );
}

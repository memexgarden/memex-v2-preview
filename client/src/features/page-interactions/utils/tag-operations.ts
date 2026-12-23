import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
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
  attachTagToContentWithRetry,
  type TagAttachContext,
} from "./attach-tag-to-content";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";

export async function addTagRelationship(
  ctx: TagAttachContext,
  {
    contentEntityId,
    tagId,
    name,
    url,
    externalId,
    savedId,
    contentType,
    startSaveIfMissing,
  }: {
    contentEntityId?: ContentEntity["id"];
    tagId?: TagEntity["id"];
    name?: TagEntity["name"];
    url?: string;
    externalId?: ContentEntity["external_id"];
    savedId?: string;
    contentType?: ContentType;
    startSaveIfMissing?: boolean;
  },
): Promise<void> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

  assertUserCanWrite(userId);

  if (tagId && name) {
    const existingTags = await ctx.deps.storage.pageInteractions.getTagEntities(
      [tagId],
      {
        user_id: userId,
      },
    );
    if (existingTags.length === 0) {
      await createNewTag(ctx, {
        id: tagId,
        tagName: name,
      });
    }
  }
  if (!tagId) {
    throw new Error("Tag ID is required");
  }

  const targetContentEntityId = contentEntityId;
  if (!targetContentEntityId) {
    throw new Error("Content entity ID is required");
  }

  await attachTagToContentWithRetry(ctx, {
    userId,
    targetId: targetContentEntityId,
    tagId,
    name,
    url:
      url ??
      (targetContentEntityId.includes("://")
        ? targetContentEntityId
        : undefined),
    externalId,
    savedId,
    contentType,
    startSaveIfMissing: startSaveIfMissing ?? true,
    retryIfTargetNotReady: startSaveIfMissing ?? true,
  });
}

export async function removeTagFromContentEntity(
  ctx: OperationContext,
  {
    contentId,
    tagId,
  }: {
    contentId: string;
    tagId: string;
  },
): Promise<void> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

  const resolvedContentEntityId =
    await ctx.deps.storage.pageInteractions.findContentEntityId(contentId, {
      user_id: userId,
    });

  if (!resolvedContentEntityId) {
    throw new Error(`Content entity not found for content ${contentId}`);
  }

  const updatedContentEntity =
    await ctx.deps.storage.pageInteractions.removeTagFromContentEntity(
      resolvedContentEntityId,
      tagId,
      { user_id: userId },
    );
  ctx.events.emitDetached({
    type: "entityUpdated",
    entity: updatedContentEntity,
  });
}

export async function createNewTag(
  ctx: OperationContext,
  params: {
    id?: string;
    tagName: string;
  },
): Promise<{ tagId: string }> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }
  const now = Date.now();
  const suppliedTagId = params.id?.trim();
  assertUserCanWrite(userId);

  const createTagResult =
    await ctx.deps.storage.pageInteractions.createTagEntity(
      {
        name: params.tagName,
        id: suppliedTagId || generateUUID(),
        created_at: now,
        updated_at: now,
      },
      userId,
    );
  const [createdTag] = await ctx.deps.storage.pageInteractions.getTagEntities(
    [createTagResult.id],
    { user_id: userId },
  );
  if (!createdTag) {
    throw new Error(`Created tag not found for id ${createTagResult.id}`);
  }

  ctx.events.emitDetached({
    type: "tagsStorageChanges",
    changes: {
      created: [
        {
          id: createdTag.id,
          data: createdTag,
          writePending: false,
        },
      ],
      updated: [],
      deleted: [],
    },
  });

  return { tagId: createTagResult.id };
}

export async function renameTag(
  ctx: OperationContext,
  params: { tagId: string; name: string },
): Promise<void> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }
  await ctx.deps.storage.pageInteractions.updateTagEntity(
    params.tagId,
    {
      name: params.name,
    },
    userId,
  );
}

export async function deleteTag(
  ctx: OperationContext,
  params: { tagId: string },
): Promise<void> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }
  await ctx.deps.storage.pageInteractions.deleteTagEntity(params.tagId, userId);
  ctx.events.emitDetached({
    type: "tagsStorageChanges",
    changes: {
      created: [],
      updated: [],
      deleted: [
        {
          id: params.tagId,
          data: undefined as never,
          writePending: false,
        },
      ],
    },
  });
}

export async function updateTag(
  ctx: OperationContext,
  params: {
    tagId: string;
    data: Partial<Omit<TagEntity, "id" | "created_at">>;
  },
): Promise<void> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }
  await ctx.deps.storage.pageInteractions.updateTagEntity(
    params.tagId,
    params.data,
    userId,
  );

  const tags = await ctx.deps.storage.pageInteractions.getTagEntities(
    [params.tagId],
    { user_id: userId },
  );
  const updatedTag = tags[0];

  if (updatedTag) {
    ctx.events.emitDetached({
      type: "tagsStorageChanges",
      changes: {
        created: [],
        updated: [
          {
            id: params.tagId,
            data: updatedTag,
            writePending: false,
          },
        ],
        deleted: [],
      },
    });
  }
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

export async function getAllTagsSorted(
  ctx: OperationContext,
): Promise<TagEntity[]> {
  try {
    await ctx.deps.services.auth.refreshIdToken();
  } catch {
    return [];
  }

  const userId = await requireCurrentUserId(ctx.deps);
  const recentlyUsedTagIds = await ctx.deps.recentlyUsedTagsStorage.getTagIds();
  const allTags =
    await ctx.deps.storage.pageInteractions.getAllTagsSortedByLastUsed(
      { recentlyUsedTagIds },
      { user_id: userId },
    );
  return allTags.filter(
    (tag) =>
      tag.type !== "folder" &&
      getSpecialTagTypeFromTag(tag) == null &&
      getTagTypeFromTag(tag) == null,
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

import { Effect } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import type {
  ContentEntity,
  PageEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { ContentEntityTags } from "../logic/types";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { OperationContext } from "./operation-context";
import { getPublicTokenReadCallOptions } from "./public-token-read-call-options";
import { requireCurrentUserId } from "./require-current-user-id";

export async function getContentInfoByExternalId(
  ctx: OperationContext,
  {
    externalId,
    normalizedUrl,
  }: {
    externalId: string;
    normalizedUrl?: string;
  },
): Promise<
  { page: ContentEntity; unsaved: false } | { page: null; unsaved: true }
> {
  const existingEntity = await ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      Effect.gen(function* () {
        const { pageInteractions } = ctx.deps.storage;
        const userId = yield* Effect.tryPromise({
          try: () => requireCurrentUserId(ctx.deps),
          catch: (error) => error,
        });
        const libraryEntity =
          yield* pageInteractions.findContentInUserLibraryByExternalIdEffect(
            externalId,
            { user_id: userId, includeFullText: false },
          );
        if (libraryEntity || !normalizedUrl) return libraryEntity;
        return yield* Effect.tryPromise({
          try: () =>
            pageInteractions.getPageInfo(normalizedUrl, { user_id: userId }),
          catch: (error) => error,
        });
      }),
      signal,
    ),
  );

  if (existingEntity) {
    if (existingEntity.type === "web") {
      const {
        html: _html,
        full_text: _fullText,
        ...pageMetadata
      } = existingEntity as PageEntity;
      return {
        page: normalizeContentEntityForClient(pageMetadata as ContentEntity),
        unsaved: false,
      };
    }
    return {
      page: normalizeContentEntityForClient(existingEntity),
      unsaved: false,
    };
  }
  return { page: null, unsaved: true };
}

export async function getHtmlFromContentEntity(
  ctx: OperationContext,
  contentId: string,
) {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

  const [entityByContentId] = await getContentEntities(ctx, {
    contentIds: [contentId],
    includeHtml: true,
  });
  const libraryContentId = entityByContentId
    ? null
    : await ctx.deps.storage.pageInteractions.getUserContentIdForLibraryEntryId(
        { userId, libraryEntryId: contentId },
      );
  const contentEntity =
    entityByContentId ??
    (libraryContentId
      ? (
          await getContentEntities(ctx, {
            contentIds: [libraryContentId],
            includeHtml: true,
          })
        )[0]
      : undefined);

  if (!contentEntity) {
    throw new Error(`Content entity not found for ID: ${contentId}`);
  }

  if (contentEntity.type === "web" || contentEntity.type === "claude") {
    return (contentEntity as PageEntity).html;
  }
  return undefined;
}

export async function getPageTags(
  ctx: OperationContext,
  params: { contentId: string },
): Promise<string[]> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return [];
  }

  const entities =
    await ctx.deps.storage.pageInteractions.getContentEntitiesByIds(
      [params.contentId],
      { user_id: userId },
    );
  return entities[0]?.tag_ids ?? [];
}

export async function getTagsForContentIds(
  ctx: OperationContext,
  params: {
    contentIds: string[];
  },
): Promise<Record<string, ContentEntityTags>> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return {};
  }

  const uniqueContentIds = [...new Set(params.contentIds.filter(isUuidString))];
  if (uniqueContentIds.length === 0) {
    return {};
  }

  const tagsByContentId =
    await ctx.deps.storage.pageInteractions.getCanonicalTagsForContentIds(
      userId,
      uniqueContentIds,
    );

  const result: Record<string, ContentEntityTags> = {};
  for (const contentId of uniqueContentIds) {
    const tags = tagsByContentId.get(contentId);
    result[contentId] = {
      tagIds: tags?.tagIds ?? [],
      tagRatings: tags?.tagRatings ?? {},
    };
  }
  return result;
}

export async function getContentEntities(
  ctx: OperationContext,
  params: {
    contentIds: string[];
    includeHtml?: boolean;
    includeTranscript?: boolean;
    includeSelectors?: boolean;
    publicNoteId?: string;
    publicToken?: string;
    sharedResourceId?: string;
  },
): Promise<ContentEntity[]> {
  if (
    params.publicToken?.trim() ||
    params.publicNoteId?.trim() ||
    params.sharedResourceId?.trim()
  ) {
    const entities = await ctx.deps.services.cloudFunctions.callFunction(
      "get-content-entities",
      {
        contentIds: params.contentIds,
        includeHtml: params.includeHtml,
        includeTranscript: params.includeTranscript,
        publicNoteId: params.publicNoteId,
        publicToken: params.publicToken,
        sharedResourceId: params.sharedResourceId,
      },
      params.publicNoteId?.trim()
        ? { skipJwtCheck: true }
        : getPublicTokenReadCallOptions(params.publicToken),
    );
    return entities.map((entity) => normalizeContentEntityForClient(entity));
  }

  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return [];
  }
  // Stored HTML, full text and transcripts live in private object
  // storage; only the get-content-entities function loads them.
  if (params.includeHtml === true || params.includeTranscript === true) {
    const entities = await ctx.deps.services.cloudFunctions.callFunction(
      "get-content-entities",
      {
        contentIds: params.contentIds,
        includeHtml: params.includeHtml,
        includeTranscript: params.includeTranscript,
      },
      { captureError: true },
    );
    return entities.map((entity) => normalizeContentEntityForClient(entity));
  }
  const entities =
    await ctx.deps.storage.pageInteractions.getContentEntitiesByIds(
      params.contentIds,
      {
        user_id: userId,
        includeSelectors: params.includeSelectors,
      },
    );
  return entities.map((entity) => normalizeContentEntityForClient(entity));
}

export async function getCurrentUserLibraryEntryIdForContentId(
  ctx: OperationContext,
  params: {
    contentEntityId: string;
  },
): Promise<string | null> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return null;
  }

  return ctx.deps.storage.pageInteractions.getUserLibraryEntryIdForContentId({
    userId,
    contentEntityId: params.contentEntityId,
  });
}

export async function getCurrentUserContentIdForLibraryEntryId(
  ctx: OperationContext,
  params: {
    libraryEntryId: string;
  },
): Promise<string | null> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return null;
  }

  return ctx.deps.storage.pageInteractions.getUserContentIdForLibraryEntryId({
    userId,
    libraryEntryId: params.libraryEntryId,
  });
}

export async function updateSelector(
  ctx: OperationContext,
  params: { selector: SelectorEntity },
): Promise<void> {
  const userId = await requireCurrentUserId(ctx.deps);
  await ctx.deps.storage.pageInteractions.updateSelector({
    userId,
    selector: params.selector,
  });
}

export async function getSelectorsByEntityIds(
  ctx: OperationContext,
  params: {
    entityIds: string[];
  },
): Promise<Record<string, Record<string, SelectorEntity>>> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return {};
  }
  return ctx.deps.storage.pageInteractions.getSelectorsByEntityIds(
    params.entityIds,
    userId,
  );
}

export async function getGlobalSelectorsForExternalId(
  ctx: OperationContext,
  params: {
    externalId: string;
  },
): Promise<SelectorEntity[]> {
  const userId = await requireCurrentUserId(ctx.deps);
  return ctx.deps.storage.pageInteractions.getGlobalSelectorsForExternalId(
    params.externalId,
    userId,
  );
}

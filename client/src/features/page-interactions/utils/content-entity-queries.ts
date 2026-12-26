import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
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

function readPageInfo(
  ctx: OperationContext,
  signal: AbortSignal,
  { externalId, normalizedUrl }: { externalId: string; normalizedUrl?: string },
) {
  return Effect.gen(function* () {
    const { pageInteractions } = ctx.deps.storage;
    const userId = yield* cacheRead(() => requireCurrentUserId(ctx.deps));
    if (signal.aborted) return yield* Effect.interrupt;
    const libraryEntity =
      yield* pageInteractions.findContentInUserLibraryByExternalIdEffect(
        externalId,
        { user_id: userId, includeFullText: false },
      );
    if (libraryEntity || !normalizedUrl) return libraryEntity;
    if (signal.aborted) return yield* Effect.interrupt;
    return yield* pageInteractions.getPageInfoEffect(normalizedUrl, {
      user_id: userId,
    });
  });
}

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
      readPageInfo(ctx, signal, { externalId, normalizedUrl }),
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

export function getHtmlFromContentEntity(
  ctx: OperationContext,
  contentId: string,
): Promise<string | undefined> {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      Effect.gen(function* () {
        const userId = yield* cacheRead(() => requireCurrentUserId(ctx.deps));
        const readEntity = (id: string) =>
          readContentEntities(ctx, {
            contentIds: [id],
            includeHtml: true,
          }).pipe(Effect.map((entities) => entities.at(0)));
        let entity = yield* readEntity(contentId);
        if (!entity) {
          const libraryContentId = yield* cacheRead(() =>
            ctx.deps.storage.pageInteractions.getUserContentIdForLibraryEntryId(
              { userId, libraryEntryId: contentId },
            ),
          );
          if (libraryContentId) entity = yield* readEntity(libraryContentId);
        }
        if (!entity) {
          return yield* Effect.fail(
            new Error(`Content entity not found for ID: ${contentId}`),
          );
        }
        return entity.type === "web" || entity.type === "claude"
          ? (entity as PageEntity).html
          : undefined;
      }),
      signal,
    ),
  );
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

interface GetContentEntitiesParams {
  contentIds: string[];
  includeHtml?: boolean;
  includeTranscript?: boolean;
  includeSelectors?: boolean;
  publicNoteId?: string;
  publicToken?: string;
  sharedResourceId?: string;
}

export function getContentEntities(
  ctx: OperationContext,
  params: GetContentEntitiesParams,
): Promise<ContentEntity[]> {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(readContentEntities(ctx, params), signal),
  );
}

function readContentEntities(
  ctx: OperationContext,
  params: GetContentEntitiesParams,
): Effect.Effect<ContentEntity[], unknown> {
  const { auth, cloudFunctions } = ctx.deps.services;
  return Effect.gen(function* () {
    if (
      params.publicToken?.trim() ||
      params.publicNoteId?.trim() ||
      params.sharedResourceId?.trim()
    ) {
      return yield* cacheRead((signal) =>
        cloudFunctions.callFunction(
          "get-content-entities",
          {
            contentIds: params.contentIds,
            includeHtml: params.includeHtml,
            includeTranscript: params.includeTranscript,
            publicNoteId: params.publicNoteId,
            publicToken: params.publicToken,
            sharedResourceId: params.sharedResourceId,
          },
          {
            ...(params.publicNoteId?.trim()
              ? { skipJwtCheck: true }
              : getPublicTokenReadCallOptions(params.publicToken)),
            signal,
          },
        ),
      );
    }

    const userId = (yield* cacheRead(() => auth.getCurrentUser()))?.uid;
    if (!userId) return [];
    // Stored HTML, full text and transcripts live in private object
    // storage; only the get-content-entities function loads them.
    if (params.includeHtml === true || params.includeTranscript === true) {
      return yield* cacheRead((signal) =>
        cloudFunctions.callFunction(
          "get-content-entities",
          {
            contentIds: params.contentIds,
            includeHtml: params.includeHtml,
            includeTranscript: params.includeTranscript,
          },
          { captureError: true, signal },
        ),
      );
    }
    return yield* cacheRead(() =>
      ctx.deps.storage.pageInteractions.getContentEntitiesByIds(
        params.contentIds,
        { user_id: userId, includeSelectors: params.includeSelectors },
      ),
    );
  }).pipe(
    Effect.flatMap((entities) =>
      Effect.try({
        try: () =>
          entities.map((entity) => normalizeContentEntityForClient(entity)),
        catch: (error) => error,
      }),
    ),
  );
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

export function updateSelector(
  ctx: OperationContext,
  params: { selector: SelectorEntity; expectedUserId?: string },
): Promise<void> {
  const request = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (error) => error });
  return runBoundaryEffect(
    Effect.gen(function* () {
      const userId = yield* request(() =>
        requireCurrentUserId(ctx.deps, params.expectedUserId),
      );
      yield* request(() =>
        ctx.deps.storage.pageInteractions.updateSelector({
          userId,
          selector: params.selector,
        }),
      );
    }),
  );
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

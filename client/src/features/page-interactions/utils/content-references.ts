import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { mergeContentReferences } from "./merge-content-references";
import type { OperationContext } from "./operation-context";
import { getPublicTokenReadCallOptions } from "./public-token-read-call-options";
import { requireCurrentUserId } from "./require-current-user-id";
import { normalizeContentReferencesForClient } from "./save-content-output";

export function getReferencesForContentId(
  ctx: OperationContext,
  {
    contentId,
    contentIds,
    publicNoteId,
    publicToken,
    sharedResourceId,
    mode,
    noteAuthorScope = "all",
    includeRelationships = false,
  }: {
    contentId: string;
    contentIds?: string[];
    publicNoteId?: string;
    publicToken?: string;
    sharedResourceId?: string;
    mode?: "content-notes" | "annotation-relationships";
    noteAuthorScope?: "own" | "shared" | "all";
    includeRelationships?: boolean;
  },
) {
  return ctx.withRpcReadSignal((callSignal) =>
    runRpcRead(
      Effect.gen(function* () {
        if (publicToken?.trim() || publicNoteId?.trim()) {
          return normalizeContentReferencesForClient(
            yield* cacheRead((signal) =>
              ctx.deps.services.cloudFunctions.callFunction(
                "get-references-for-content-id",
                {
                  contentId,
                  publicToken,
                  publicNoteId,
                  sharedResourceId,
                  mode,
                  ...(includeRelationships ? { includeRelationships } : {}),
                },
                {
                  ...(publicNoteId?.trim()
                    ? { skipJwtCheck: true }
                    : getPublicTokenReadCallOptions(publicToken)),
                  signal,
                },
              ),
            ),
          );
        }

        const user = yield* cacheRead(() =>
          ctx.deps.services.auth.getCurrentUser(),
        );
        if (!user?.uid) {
          if (sharedResourceId?.trim()) {
            return normalizeContentReferencesForClient(
              yield* cacheRead((signal) =>
                ctx.deps.services.cloudFunctions.callFunction(
                  "get-references-for-content-id",
                  {
                    contentId,
                    publicToken,
                    sharedResourceId,
                    mode,
                    ...(includeRelationships ? { includeRelationships } : {}),
                  },
                  { signal },
                ),
              ),
            );
          }
          return yield* Effect.fail(new Error("User ID is required"));
        }

        if (mode === "annotation-relationships") {
          return normalizeContentReferencesForClient(
            yield* cacheRead((signal) =>
              ctx.deps.storage.pageInteractions.getAnnotationRelationshipContext(
                contentIds ?? [contentId],
                { signal },
              ),
            ),
          );
        }

        if (noteAuthorScope === "own") {
          return normalizeContentReferencesForClient(
            yield* cacheRead((signal) =>
              ctx.deps.storage.pageInteractions.getCurrentUserPageAnnotations(
                contentIds ?? [contentId],
                {
                  includeRelationships,
                  currentContentEntityId: contentId,
                  signal,
                },
              ),
            ),
          );
        }

        if (noteAuthorScope === "shared") {
          return normalizeContentReferencesForClient(
            yield* cacheRead((signal) =>
              ctx.deps.storage.pageInteractions.getSocialPageAnnotations(
                contentIds ?? [contentId],
                { includeRelationships, signal },
              ),
            ),
          );
        }

        const ownReferences = yield* cacheRead((signal) =>
          ctx.deps.storage.pageInteractions.getCurrentUserPageAnnotations(
            contentIds ?? [contentId],
            {
              includeRelationships,
              currentContentEntityId: contentId,
              signal,
            },
          ),
        );
        const sharedReferences = yield* cacheRead((signal) =>
          ctx.deps.storage.pageInteractions.getSocialPageAnnotations(
            contentIds ?? [contentId],
            { includeRelationships, signal },
          ),
        );

        return normalizeContentReferencesForClient(
          mergeContentReferences([ownReferences, sharedReferences]),
        );
      }),
      callSignal,
    ),
  );
}

export async function getAnnotationRepliesForContentId(
  ctx: OperationContext,
  { contentId }: { contentId: string },
) {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

  return normalizeContentReferencesForClient(
    await ctx.deps.storage.pageInteractions.getAnnotationRepliesForLibraryEntry(
      userId,
      contentId,
    ),
  );
}

export function getReferencedContentForContentId(
  ctx: OperationContext,
  {
    contentId,
    publicNoteId,
    publicToken,
    sharedResourceId,
  }: {
    contentId: string;
    publicNoteId?: string;
    publicToken?: string;
    sharedResourceId?: string;
  },
) {
  const isShared = Boolean(
    publicToken?.trim() || publicNoteId?.trim() || sharedResourceId?.trim(),
  );
  const readShared = cacheRead((signal) =>
    ctx.deps.services.cloudFunctions.callFunction(
      "get-referenced-content-for-content-id",
      { contentId, publicNoteId, publicToken, sharedResourceId },
      {
        ...(publicNoteId?.trim()
          ? { skipJwtCheck: true }
          : getPublicTokenReadCallOptions(publicToken)),
        signal,
      },
    ),
  );
  const readOwn = cacheRead(() => requireCurrentUserId(ctx.deps)).pipe(
    Effect.flatMap((userId) =>
      cacheRead(() =>
        ctx.deps.storage.pageInteractions.getReferencedContentForUserLibraryEntry(
          userId,
          contentId,
        ),
      ),
    ),
  );
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      (isShared ? readShared : readOwn).pipe(
        Effect.flatMap((references) =>
          Effect.try({
            try: () => normalizeContentReferencesForClient(references),
            catch: (error) => error,
          }),
        ),
      ),
      signal,
    ),
  );
}

export function getUserProfilesByIds(
  ctx: OperationContext,
  { userIds }: { userIds: string[] },
) {
  return ctx.withRpcReadSignal((callSignal) =>
    runRpcRead(
      cacheRead((signal) =>
        ctx.deps.services.cloudFunctions.callFunction(
          "get-user-profiles-by-ids",
          { userIds },
          { signal },
        ),
      ),
      callSignal,
    ),
  );
}

export async function createReferenceBetweenContentEntities(
  ctx: OperationContext,
  {
    sourceContentId,
    targetContentId,
  }: {
    sourceContentId: string;
    targetContentId: string;
  },
) {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

  return ctx.deps.storage.pageInteractions.createReferenceBetweenUserLibraryEntriesByContentId(
    userId,
    sourceContentId,
    targetContentId,
  );
}

export async function getChatThreadsForContentId(
  ctx: OperationContext,
  { contentId }: { contentId: string },
) {
  const userId = await requireCurrentUserId(ctx.deps);
  return ctx.deps.storage.pageInteractions.getChatThreadsForContentId(
    userId,
    contentId,
  );
}

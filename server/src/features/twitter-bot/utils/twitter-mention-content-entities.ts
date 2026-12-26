import { Effect } from "effect";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import { hydrateContentEntityBodiesEffect } from "../../core/utils/hydrate-content-entity-bodies";
import type { ProcessTwitterMentionDeps } from "../logic/types";
import { call, callWrite } from "./bot-effects";
import { hasReadyYoutubeMediaReference } from "./process-twitter-mention-helpers";
import { ensureValidUserLibraryId } from "./twitter-mention-library-entries";
import {
  hasTranscribableMediaCandidate,
  isEnrichmentDoneStatus,
} from "./twitter-mention-media-status";

type TweetStorageDeps = Pick<ProcessTwitterMentionDeps, "storage">;
type TweetSaveDeps = Pick<
  ProcessTwitterMentionDeps,
  "contentWorkflows" | "storage"
>;

type SavedTwitterLibraryEntry = {
  libraryId: string;
  contentEntityId: string;
  reusedExistingEntity?: boolean;
  enrichedTweetEntity?: TweetContentEntity | null;
};

type FirstMentionFastPathTargetTweet = {
  contentEntityId: string;
  enrichedTweetEntity: TweetContentEntity;
};

function canSaveReplyContentEntity(tweetId: string): boolean {
  return /^\d+$/.test(tweetId);
}

export function startFirstMentionTargetTweetFastPath(params: {
  deps: TweetSaveDeps;
  tweetId: string;
}): Effect.Effect<FirstMentionFastPathTargetTweet, unknown> {
  return Effect.gen(function* () {
    const deterministicTweetId = yield* call(() =>
      mapSharedContentIdDeterministic({
        type: "twitter",
        externalId: params.tweetId,
      }),
    );
    const saveResult = yield* callWrite(() =>
      params.deps.contentWorkflows.saveContentEntity(
        {
          data: {
            id: deterministicTweetId,
            type: "twitter",
            external_id: params.tweetId,
            created_at: Date.now(),
            updated_at: Date.now(),
          },
          skipUserLibrary: true,
          skipBilling: true,
          waitForEnrichment: true,
        },
        null,
      ),
    );

    const savedEntity = saveResult.entity as {
      contentEntityId?: unknown;
    };
    const contentEntityId =
      typeof savedEntity.contentEntityId === "string" &&
      savedEntity.contentEntityId.trim().length > 0
        ? savedEntity.contentEntityId
        : null;
    if (!contentEntityId) {
      return yield* Effect.fail(
        new Error(
          `First-mention target tweet fast path did not return a content entity ID for ${params.tweetId}`,
        ),
      );
    }

    const enrichedTweetEntity =
      saveResult.entity &&
      typeof saveResult.entity === "object" &&
      !Array.isArray(saveResult.entity)
        ? ({
            ...(saveResult.entity as object),
            id: contentEntityId,
            type: "twitter",
          } as TweetContentEntity)
        : yield* loadMentionTweetEntity(contentEntityId, params.deps);

    if (!enrichedTweetEntity) {
      return yield* Effect.fail(
        new Error(
          `First-mention target tweet fast path did not load content entity ${contentEntityId}`,
        ),
      );
    }

    return {
      contentEntityId,
      enrichedTweetEntity,
    };
  });
}

export function loadMentionTweetEntity(
  contentEntityId: string,
  deps: TweetStorageDeps,
): Effect.Effect<TweetContentEntity | null, unknown> {
  return Effect.gen(function* () {
    const data =
      yield* deps.storage.twitterBot.loadTweetContentEntity(contentEntityId);
    if (!data) {
      return null;
    }

    // Transcript replies read the stored media transcripts.
    const metadata = yield* deps.storage.contentBodies.hydrateBodiesEffect(
      (data.metadata ?? {}) as Record<string, unknown>,
      { transcripts: true },
    );
    return {
      ...metadata,
      status: data.lifecycle_status ?? undefined,
      id: data.id,
      type: "twitter",
    } as TweetContentEntity & { status?: string };
  });
}

export function loadMentionTweetEntityByExternalId(
  tweetId: string,
  userId: string,
  deps: TweetStorageDeps,
): Effect.Effect<TweetContentEntity | null, unknown> {
  return Effect.gen(function* () {
    const entity = yield* call(() =>
      deps.storage.pageInteractions.getContentEntityByExternalId(
        tweetId,
        userId,
      ),
    );
    if (!entity || entity.type !== "twitter") {
      return null;
    }

    const [hydratedEntity] = yield* hydrateContentEntityBodiesEffect({
      contentBodies: deps.storage.contentBodies,
      entities: [entity],
      bodies: { transcripts: true },
    });
    return hydratedEntity;
  });
}

function refreshMentionTweetEntity(params: {
  deps: TweetSaveDeps;
  tweetId: string;
  userId: string;
}): Effect.Effect<SavedTwitterLibraryEntry, unknown> {
  return Effect.gen(function* () {
    const now = Date.now();
    const deterministicTweetId = yield* call(() =>
      mapSharedContentIdDeterministic({
        type: "twitter",
        externalId: params.tweetId,
      }),
    );
    const saveResult = yield* callWrite(() =>
      params.deps.contentWorkflows.saveContentEntity(
        {
          data: {
            id: deterministicTweetId,
            type: "twitter",
            external_id: params.tweetId,
            created_at: now,
            updated_at: now,
          },
          skipBilling: true,
          waitForEnrichment: true,
        },
        params.userId,
      ),
    );

    const savedEntity = saveResult.entity as {
      id?: unknown;
      contentEntityId?: unknown;
      userLibraryId?: unknown;
    };
    const contentEntityId =
      typeof savedEntity.contentEntityId === "string" &&
      savedEntity.contentEntityId.trim().length > 0
        ? savedEntity.contentEntityId
        : null;
    const libraryId =
      typeof savedEntity.userLibraryId === "string" &&
      savedEntity.userLibraryId.trim().length > 0
        ? savedEntity.userLibraryId
        : contentEntityId != null
          ? yield* call(() =>
              params.deps.storage.pageInteractions.findLibraryEntryId(
                contentEntityId,
                params.userId,
              ),
            )
          : null;
    const enrichedTweetEntity =
      contentEntityId &&
      saveResult.entity &&
      typeof saveResult.entity === "object" &&
      !Array.isArray(saveResult.entity)
        ? ({
            ...(saveResult.entity as object),
            id: contentEntityId,
            type: "twitter",
          } as TweetContentEntity)
        : null;

    if (!libraryId || !contentEntityId) {
      return yield* Effect.fail(
        new Error("Twitter bot target tweet save did not return IDs"),
      );
    }

    return {
      libraryId,
      contentEntityId,
      enrichedTweetEntity,
    };
  });
}

export function ensureMentionTweetEntity(params: {
  deps: Pick<
    ProcessTwitterMentionDeps,
    "contentWorkflows" | "storage" | "services" | "syncSearchContentUserIds"
  >;
  tweetId: string;
  userId: string;
}): Effect.Effect<SavedTwitterLibraryEntry, unknown> {
  return Effect.gen(function* () {
    const existingContentEntityId =
      yield* params.deps.storage.twitterBot.findTweetContentEntityId(
        params.tweetId,
      );

    if (existingContentEntityId) {
      const existingLibraryId = yield* ensureValidUserLibraryId({
        deps: params.deps,
        userId: params.userId,
        contentEntityId: existingContentEntityId,
      });
      const existingTweetEntity = yield* loadMentionTweetEntity(
        existingContentEntityId,
        params.deps,
      );

      if (existingLibraryId && existingTweetEntity) {
        const transcriptGroups = extractTwitterVideoTranscriptGroups(
          existingTweetEntity.media,
        );
        const hasReadyYoutubeMedia = hasReadyYoutubeMediaReference(
          existingTweetEntity.media,
        );
        const hasTranscriptSourceCandidates = hasTranscribableMediaCandidate(
          existingTweetEntity.media,
        );

        if (
          transcriptGroups.length > 0 ||
          hasReadyYoutubeMedia ||
          (!hasTranscriptSourceCandidates &&
            isEnrichmentDoneStatus(existingTweetEntity))
        ) {
          return {
            libraryId: existingLibraryId,
            contentEntityId: existingContentEntityId,
            enrichedTweetEntity: existingTweetEntity,
            reusedExistingEntity: true,
          };
        }
      }

      const refreshed = yield* refreshMentionTweetEntity({
        deps: params.deps,
        tweetId: params.tweetId,
        userId: params.userId,
      });

      return {
        ...refreshed,
        reusedExistingEntity: true,
      };
    }

    return {
      ...(yield* refreshMentionTweetEntity({
        deps: params.deps,
        tweetId: params.tweetId,
        userId: params.userId,
      })),
      reusedExistingEntity: false,
    };
  });
}

export function saveReplyContentEntity(params: {
  deps: Pick<
    ProcessTwitterMentionDeps,
    "contentWorkflows" | "mentionConfig" | "storage"
  >;
  tweetId: string;
  text: string;
  userId: string;
}): Effect.Effect<{ libraryId: string } | null, unknown> {
  return Effect.gen(function* () {
    if (!canSaveReplyContentEntity(params.tweetId)) {
      return null;
    }

    const now = Date.now();
    const deterministicTweetId = yield* call(() =>
      mapSharedContentIdDeterministic({
        type: "twitter",
        externalId: params.tweetId,
      }),
    );
    const saveResult = yield* callWrite(() =>
      params.deps.contentWorkflows.saveContentEntity(
        {
          data: {
            id: deterministicTweetId,
            type: "twitter",
            external_id: params.tweetId,
            author_name: params.deps.mentionConfig.replyAuthorName,
            author_handle: params.deps.mentionConfig.botHandle,
            created_at: now,
            updated_at: now,
          } satisfies Partial<TweetContentEntity>,
          skipBilling: true,
        },
        params.userId,
      ),
    );

    const savedReplyEntity = saveResult.entity as {
      id?: unknown;
      contentEntityId?: unknown;
      userLibraryId?: unknown;
    };
    const contentEntityId =
      typeof savedReplyEntity.contentEntityId === "string" &&
      savedReplyEntity.contentEntityId.trim().length > 0
        ? savedReplyEntity.contentEntityId
        : typeof savedReplyEntity.id === "string" &&
            savedReplyEntity.id.trim().length > 0
          ? savedReplyEntity.id
          : null;
    const libraryId =
      typeof savedReplyEntity.userLibraryId === "string" &&
      savedReplyEntity.userLibraryId.trim().length > 0
        ? savedReplyEntity.userLibraryId
        : contentEntityId != null
          ? yield* call(() =>
              params.deps.storage.pageInteractions.findLibraryEntryId(
                contentEntityId,
                params.userId,
              ),
            )
          : null;

    if (!libraryId) {
      return yield* Effect.fail(
        new Error(
          `Twitter bot reply save did not return a library ID for reply ${params.tweetId}`,
        ),
      );
    }

    return {
      libraryId,
    };
  });
}

export function saveReplyReference(params: {
  deps: TweetStorageDeps;
  userId: string;
  sourceLibraryId: string;
  targetLibraryId: string;
}): Effect.Effect<void, unknown> {
  const { deps, ...reference } = params;
  return callWrite(() =>
    deps.storage.pageInteractions.saveUserLibraryReference(reference),
  );
}

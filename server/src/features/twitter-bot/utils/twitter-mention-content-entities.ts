import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import { hydrateContentEntityBodies } from "../../core/utils/hydrate-content-entity-bodies";
import type { ProcessTwitterMentionDeps } from "../logic/types";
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

export function canSaveReplyContentEntity(tweetId: string): boolean {
  return /^\d+$/.test(tweetId);
}

export async function startFirstMentionTargetTweetFastPath(params: {
  deps: TweetSaveDeps;
  tweetId: string;
}): Promise<FirstMentionFastPathTargetTweet> {
  const deterministicTweetId = await mapSharedContentIdDeterministic({
    type: "twitter",
    externalId: params.tweetId,
  });
  const saveResult = await params.deps.contentWorkflows.saveContentEntity(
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
    throw new Error(
      `First-mention target tweet fast path did not return a content entity ID for ${params.tweetId}`,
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
      : await loadMentionTweetEntity(contentEntityId, params.deps);

  if (!enrichedTweetEntity) {
    throw new Error(
      `First-mention target tweet fast path did not load content entity ${contentEntityId}`,
    );
  }

  return {
    contentEntityId,
    enrichedTweetEntity,
  };
}

export async function loadMentionTweetEntity(
  contentEntityId: string,
  deps: TweetStorageDeps,
): Promise<TweetContentEntity | null> {
  const data =
    await deps.storage.twitterBot.loadTweetContentEntity(contentEntityId);

  if (!data) {
    return null;
  }

  // Transcript replies read the stored media transcripts.
  return {
    ...(await deps.storage.contentBodies.hydrateBodies(
      (data.metadata ?? {}) as Record<string, unknown>,
      { transcripts: true },
    )),
    status: data.lifecycle_status ?? undefined,
    id: data.id,
    type: "twitter",
  } as TweetContentEntity & { status?: string };
}

export async function loadMentionTweetEntityByExternalId(
  tweetId: string,
  userId: string,
  deps: TweetStorageDeps,
): Promise<TweetContentEntity | null> {
  const entity =
    await deps.storage.pageInteractions.getContentEntityByExternalId(
      tweetId,
      userId,
    );
  if (!entity || entity.type !== "twitter") {
    return null;
  }

  const [hydratedEntity] = await hydrateContentEntityBodies({
    contentBodies: deps.storage.contentBodies,
    entities: [entity],
    bodies: { transcripts: true },
  });
  return hydratedEntity;
}

async function loadTweetContentEntityIdByExternalId(
  tweetId: string,
  deps: TweetStorageDeps,
): Promise<string | null> {
  return deps.storage.twitterBot.findTweetContentEntityId(tweetId);
}

async function refreshMentionTweetEntity(params: {
  deps: TweetSaveDeps;
  tweetId: string;
  userId: string;
}): Promise<SavedTwitterLibraryEntry> {
  const now = Date.now();
  const deterministicTweetId = await mapSharedContentIdDeterministic({
    type: "twitter",
    externalId: params.tweetId,
  });
  const saveResult = await params.deps.contentWorkflows.saveContentEntity(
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
        ? await params.deps.storage.pageInteractions.findLibraryEntryId(
            contentEntityId,
            params.userId,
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
    throw new Error("Twitter bot target tweet save did not return IDs");
  }

  return {
    libraryId,
    contentEntityId,
    enrichedTweetEntity,
  };
}

export async function ensureMentionTweetEntity(params: {
  deps: Pick<
    ProcessTwitterMentionDeps,
    "contentWorkflows" | "storage" | "services" | "syncSearchContentUserIds"
  >;
  tweetId: string;
  userId: string;
}): Promise<SavedTwitterLibraryEntry> {
  const existingContentEntityId = await loadTweetContentEntityIdByExternalId(
    params.tweetId,
    params.deps,
  );

  if (existingContentEntityId) {
    const existingLibraryId = await ensureValidUserLibraryId({
      deps: params.deps,
      userId: params.userId,
      contentEntityId: existingContentEntityId,
    });
    const existingTweetEntity = await loadMentionTweetEntity(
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

    const refreshed = await refreshMentionTweetEntity({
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
    ...(await refreshMentionTweetEntity({
      deps: params.deps,
      tweetId: params.tweetId,
      userId: params.userId,
    })),
    reusedExistingEntity: false,
  };
}

export async function saveReplyContentEntity(params: {
  deps: Pick<
    ProcessTwitterMentionDeps,
    "contentWorkflows" | "mentionConfig" | "storage"
  >;
  tweetId: string;
  text: string;
  userId: string;
}): Promise<{ libraryId: string } | null> {
  if (!canSaveReplyContentEntity(params.tweetId)) {
    return null;
  }

  const now = Date.now();
  const deterministicTweetId = await mapSharedContentIdDeterministic({
    type: "twitter",
    externalId: params.tweetId,
  });
  const saveResult = await params.deps.contentWorkflows.saveContentEntity(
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
        ? await params.deps.storage.pageInteractions.findLibraryEntryId(
            contentEntityId,
            params.userId,
          )
        : null;

  if (!libraryId) {
    throw new Error(
      `Twitter bot reply save did not return a library ID for reply ${params.tweetId}`,
    );
  }

  return {
    libraryId,
  };
}

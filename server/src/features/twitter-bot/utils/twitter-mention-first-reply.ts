import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import type { OpenRouterBillingContext } from "~/features/open-router/types";
import type {
  ProcessTwitterMentionDeps,
  TwitterBotMentionWorkflows,
} from "../logic/types";
import type {
  ProcessTwitterMentionResult,
  TwitterBotMentionIntent,
  TwitterBotMentionRow,
} from "../types";
import { hasReadyYoutubeMediaReference } from "./process-twitter-mention-helpers";
import { schedulePostReplyFinalization } from "./schedule-post-reply-finalization";
import {
  canSaveReplyContentEntity,
  saveReplyContentEntity,
  startFirstMentionTargetTweetFastPath,
} from "./twitter-mention-content-entities";
import { attachTargetTweetContentEntityToUserWithRetry } from "./twitter-mention-library-entries";
import { getMissingTranscriptFailureReason } from "./twitter-mention-media-status";
import { buildAndPostTranscriptSourceThreads } from "./twitter-mention-reply-threads";
import { buildDashboardFooter } from "./twitter-mention-reply-text";
import type { MentionReplyTiming } from "./twitter-mention-reply-timing";
import {
  loadMentionRow,
  updateMentionRow,
  upsertMentionRow,
  upsertRecoveredMentionRow,
} from "./twitter-mention-rows";

async function resolveFirstMentionRowForFinalization(params: {
  deps: Pick<ProcessTwitterMentionDeps, "storage">;
  tweetId: string;
  fallbackMentionRow: TwitterBotMentionRow;
  mentionText: string;
  inReplyToTweetId: string;
  mentionTwitterUserId: string | null;
  mentionTwitterHandle: string | null;
  updates: Parameters<typeof updateMentionRow>[2];
}): Promise<TwitterBotMentionRow> {
  const currentMentionRow = await loadMentionRow(params.tweetId, params.deps);
  if (currentMentionRow) {
    if (currentMentionRow.id !== params.fallbackMentionRow.id) {
      await updateMentionRow(currentMentionRow.id, params.deps, params.updates);
    }
    return currentMentionRow;
  }

  if (!params.mentionTwitterUserId || !params.mentionTwitterHandle) {
    return params.fallbackMentionRow;
  }

  // Under heavier integration-test load the mention-row upsert can take
  // longer to become visible than the happy-path request itself.
  const retryUntil = Date.now() + 2_000;
  while (Date.now() < retryUntil) {
    await upsertMentionRow({
      deps: params.deps,
      tweetId: params.tweetId,
      mentionText: params.mentionText,
      inReplyToTweetId: params.inReplyToTweetId,
      userId: null,
      twitterUserId: params.mentionTwitterUserId,
      twitterHandle: params.mentionTwitterHandle,
    });

    const recoveredMentionRow = await loadMentionRow(
      params.tweetId,
      params.deps,
    );
    if (recoveredMentionRow) {
      await updateMentionRow(
        recoveredMentionRow.id,
        params.deps,
        params.updates,
      );
      return recoveredMentionRow;
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  return params.fallbackMentionRow;
}

export async function finalizeFirstMentionReply(params: {
  deps: Pick<
    ProcessTwitterMentionDeps,
    | "contentWorkflows"
    | "mentionConfig"
    | "services"
    | "storage"
    | "syncSearchContentUserIds"
  >;
  tweetId: string;
  mentionId: string;
  status: TwitterBotMentionRow["status"];
  targetContentEntityId?: string | null;
  replyTweetId?: string | null;
  replyText?: string | null;
  replyPostedAt: number;
  userPromise: Promise<
    Awaited<ReturnType<TwitterBotMentionWorkflows["getOrCreateUser"]>>
  >;
  mentionRecovery?: {
    mentionText: string;
    inReplyToTweetId: string;
    twitterUserId: string;
    twitterHandle: string;
    intent?: TwitterBotMentionIntent;
    replyThreadTweetIds?: string[];
    failureReason?: string | null;
  };
}): Promise<void> {
  let userReadyAt: number | undefined;
  let targetLibraryAttachedAt: number | undefined;
  let replyLibraryAttachedAt: number | undefined;
  let userInitSucceeded = false;
  let targetLibraryAttached = false;
  let replyLibraryAttached = false;
  let mentionId = params.mentionId;
  let replyLibraryId: string | null = null;

  let mentionRow = await loadMentionRow(params.tweetId, params.deps);
  if (
    !mentionRow &&
    params.mentionRecovery?.mentionText &&
    params.mentionRecovery?.twitterUserId &&
    params.mentionRecovery?.twitterHandle
  ) {
    await upsertMentionRow({
      deps: params.deps,
      tweetId: params.tweetId,
      mentionText: params.mentionRecovery.mentionText,
      inReplyToTweetId: params.mentionRecovery.inReplyToTweetId,
      userId: null,
      twitterUserId: params.mentionRecovery.twitterUserId,
      twitterHandle: params.mentionRecovery.twitterHandle,
    });

    mentionRow = await loadMentionRow(params.tweetId, params.deps);
    if (mentionRow) {
      await updateMentionRow(mentionRow.id, params.deps, {
        intent: params.mentionRecovery.intent,
        status: params.status,
        reply_thread_tweet_ids:
          params.mentionRecovery.replyThreadTweetIds ?? [],
        failure_reason: params.mentionRecovery.failureReason ?? null,
      });
    }
  }
  if (mentionRow) {
    mentionId = mentionRow.id;
  }

  const user = await params.userPromise;
  userInitSucceeded = true;
  userReadyAt = Date.now();

  await updateMentionRow(mentionId, params.deps, {
    user_id: user.id,
    status: params.status,
  });

  let targetLibraryId: string | null = null;
  if (params.targetContentEntityId) {
    const targetAttachResult =
      await attachTargetTweetContentEntityToUserWithRetry({
        deps: params.deps,
        userId: user.id,
        contentEntityId: params.targetContentEntityId,
      });
    targetLibraryId = targetAttachResult.libraryId;
    targetLibraryAttached = true;
    targetLibraryAttachedAt = Date.now();

    await updateMentionRow(mentionId, params.deps, {
      user_id: user.id,
      status: params.status,
      target_user_library_id: targetLibraryId,
    });
  }

  if (params.replyTweetId && params.replyText) {
    const replySaveResult = await saveReplyContentEntity({
      deps: params.deps,
      tweetId: params.replyTweetId,
      text: params.replyText,
      userId: user.id,
    });
    if (replySaveResult) {
      replyLibraryAttached = true;
      replyLibraryAttachedAt = Date.now();
      replyLibraryId = replySaveResult.libraryId;

      if (targetLibraryId) {
        await params.deps.storage.pageInteractions.saveUserLibraryReference({
          userId: user.id,
          sourceLibraryId: replySaveResult.libraryId,
          targetLibraryId,
        });
      }

      await updateMentionRow(mentionId, params.deps, {
        user_id: user.id,
        status: params.status,
        target_user_library_id: targetLibraryId,
        reply_user_library_id: replySaveResult.libraryId,
      });
    } else if (!canSaveReplyContentEntity(params.replyTweetId)) {
      replyLibraryAttached = true;
    }
  } else {
    replyLibraryAttached = true;
  }

  if (params.mentionRecovery) {
    const recoveredMentionRow = await upsertRecoveredMentionRow({
      deps: params.deps,
      tweetId: params.tweetId,
      mentionText: params.mentionRecovery.mentionText,
      inReplyToTweetId: params.mentionRecovery.inReplyToTweetId,
      userId: user.id,
      twitterUserId: params.mentionRecovery.twitterUserId,
      twitterHandle: params.mentionRecovery.twitterHandle,
      intent: params.mentionRecovery.intent,
      status: params.status,
      replyThreadTweetIds: params.mentionRecovery.replyThreadTweetIds,
      failureReason: params.mentionRecovery.failureReason,
      targetUserLibraryId: targetLibraryId,
      replyUserLibraryId: replyLibraryId,
    });

    if (recoveredMentionRow) {
      mentionId = recoveredMentionRow.id;
    }
  }
}

export async function replyToFirstMention(params: {
  deps: ProcessTwitterMentionDeps;
  tweetId: string;
  mentionRow: TwitterBotMentionRow;
  intent: TwitterBotMentionIntent;
  mentionText: string;
  targetTweetId: string;
  mentionTwitterUserId: string | null;
  mentionTwitterHandle: string | null;
  mentionTwitterName: string | null;
  commandPromise: Promise<{
    outputLanguage: string;
    billingContext: OpenRouterBillingContext;
  }>;
  timing: MentionReplyTiming;
}): Promise<ProcessTwitterMentionResult> {
  const {
    deps,
    tweetId,
    mentionRow,
    intent,
    mentionText,
    targetTweetId,
    mentionTwitterUserId,
    mentionTwitterHandle,
    mentionTwitterName,
    commandPromise,
    timing,
  } = params;

  if (!mentionTwitterUserId || !mentionTwitterHandle) {
    throw new Error(
      "Missing twitter user identity for first-mention fast path",
    );
  }

  const userPromise = deps.mentionWorkflows.getOrCreateUser({
    twitterUserId: mentionTwitterUserId,
    twitterHandle: mentionTwitterHandle,
    twitterName: mentionTwitterName,
  });
  const replyFooter = buildDashboardFooter(mentionTwitterHandle);
  timing.targetTweetSaveStartedAt = Date.now();
  const targetTweetFastPathPromise = startFirstMentionTargetTweetFastPath({
    deps: deps,
    tweetId: targetTweetId,
  }).then((targetTweet) => {
    timing.transcriptAvailableAt = Date.now();
    return targetTweet;
  });
  const [command, fastPathTargetTweet] = await Promise.all([
    commandPromise,
    targetTweetFastPathPromise,
  ]);

  let enrichedTargetTweetEntity = fastPathTargetTweet.enrichedTweetEntity;
  let transcriptGroups = extractTwitterVideoTranscriptGroups(
    enrichedTargetTweetEntity.media,
  );
  let hasReadyYoutubeMedia = hasReadyYoutubeMediaReference(
    enrichedTargetTweetEntity.media,
  );

  if (!transcriptGroups.length && !hasReadyYoutubeMedia) {
    await updateMentionRow(mentionRow.id, deps, {
      intent,
      status: "failed",
      reply_thread_tweet_ids: [],
      failure_reason: getMissingTranscriptFailureReason(
        enrichedTargetTweetEntity.media,
      ),
    });
    return {
      processed: true,
      status: "failed",
    };
  }

  const { replyTweetIds, firstReplyText } =
    await buildAndPostTranscriptSourceThreads({
      deps: deps,
      mentionTweetId: mentionRow.tweet_id,
      intent,
      targetContentEntityId: fastPathTargetTweet.contentEntityId,
      enrichedTweetEntity: enrichedTargetTweetEntity,
      transcriptGroups,
      footer: replyFooter,
      outputLanguage: command.outputLanguage,
      billingContext: command.billingContext,
    });
  timing.replyGeneratedAt = Date.now();
  timing.replyPostedAt = Date.now();
  const replyText = firstReplyText;

  await updateMentionRow(mentionRow.id, deps, {
    intent,
    status: "replied",
    reply_thread_tweet_ids: replyTweetIds,
    failure_reason: null,
  });
  const mentionRowForFinalization = await resolveFirstMentionRowForFinalization(
    {
      deps: deps,
      tweetId,
      fallbackMentionRow: mentionRow,
      mentionText,
      inReplyToTweetId: targetTweetId,
      mentionTwitterUserId,
      mentionTwitterHandle,
      updates: {
        intent,
        status: "replied",
        reply_thread_tweet_ids: replyTweetIds,
        failure_reason: null,
      },
    },
  );
  if (typeof timing.replyPostedAt === "number") {
    schedulePostReplyFinalization(
      finalizeFirstMentionReply({
        deps: deps,
        tweetId,
        mentionId: mentionRowForFinalization.id,
        status: "replied",
        targetContentEntityId: fastPathTargetTweet.contentEntityId,
        replyTweetId: replyTweetIds[0] ?? null,
        replyText,
        replyPostedAt: timing.replyPostedAt,
        userPromise,
        mentionRecovery: {
          mentionText,
          inReplyToTweetId: targetTweetId,
          twitterUserId: mentionTwitterUserId ?? "",
          twitterHandle: mentionTwitterHandle ?? "",
          intent,
          replyThreadTweetIds: replyTweetIds,
          failureReason: null,
        },
      }),
      {
        tweetId,
        mentionId: mentionRowForFinalization.id,
        backendSentry: deps.services.backendSentry,
        backgroundTask: deps.backgroundTask,
      },
    );
  }
  return {
    processed: true,
    status: "replied",
    replyTweetIds,
  };
}

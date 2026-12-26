import { Clock, Effect, Exit, Fiber } from "effect";
import type { UserDoc } from "@app/common/features/users/types";
import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import type { OpenRouterBillingContext } from "~/features/open-router/types";
import type { ProcessTwitterMentionDeps } from "../logic/types";
import type {
  ProcessTwitterMentionResult,
  TwitterBotMentionIntent,
  TwitterBotMentionRow,
} from "../types";
import { hasReadyYoutubeMediaReference } from "./process-twitter-mention-helpers";
import { schedulePostReplyFinalization } from "./schedule-post-reply-finalization";
import {
  saveReplyContentEntity,
  saveReplyReference,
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

const ROW_RECOVERY_LIMIT_MS = 2_000;
const ROW_RECOVERY_DELAY_MS = 25;

function resolveFirstMentionRowForFinalization(params: {
  deps: Pick<ProcessTwitterMentionDeps, "storage">;
  tweetId: string;
  fallbackMentionRow: TwitterBotMentionRow;
  mentionText: string;
  inReplyToTweetId: string;
  mentionTwitterUserId: string | null;
  mentionTwitterHandle: string | null;
  updates: Parameters<typeof updateMentionRow>[2];
}): Effect.Effect<TwitterBotMentionRow, unknown> {
  return Effect.gen(function* () {
    const currentMentionRow = yield* loadMentionRow(
      params.tweetId,
      params.deps,
    );
    if (currentMentionRow) {
      if (currentMentionRow.id !== params.fallbackMentionRow.id) {
        yield* updateMentionRow(
          currentMentionRow.id,
          params.deps,
          params.updates,
        );
      }
      return currentMentionRow;
    }

    if (!params.mentionTwitterUserId || !params.mentionTwitterHandle) {
      return params.fallbackMentionRow;
    }

    // Under heavier integration-test load the mention-row upsert can take
    // longer to become visible than the happy-path request itself.
    const retryUntil = (yield* Clock.currentTimeMillis) + ROW_RECOVERY_LIMIT_MS;
    while ((yield* Clock.currentTimeMillis) < retryUntil) {
      yield* upsertMentionRow({
        deps: params.deps,
        tweetId: params.tweetId,
        mentionText: params.mentionText,
        inReplyToTweetId: params.inReplyToTweetId,
        userId: null,
        twitterUserId: params.mentionTwitterUserId,
        twitterHandle: params.mentionTwitterHandle,
      });

      const recoveredMentionRow = yield* loadMentionRow(
        params.tweetId,
        params.deps,
      );
      if (recoveredMentionRow) {
        yield* updateMentionRow(
          recoveredMentionRow.id,
          params.deps,
          params.updates,
        );
        return recoveredMentionRow;
      }

      yield* Effect.sleep(ROW_RECOVERY_DELAY_MS);
    }

    return params.fallbackMentionRow;
  });
}

export function finalizeFirstMentionReply(params: {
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
  /** Null when the creation failed: that work reports its own failure. */
  user: Effect.Effect<UserDoc | null, unknown>;
  mentionRecovery?: {
    mentionText: string;
    inReplyToTweetId: string;
    twitterUserId: string;
    twitterHandle: string;
    intent?: TwitterBotMentionIntent;
    replyThreadTweetIds?: string[];
    failureReason?: string | null;
  };
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    let mentionId = params.mentionId;
    let replyLibraryId: string | null = null;

    let mentionRow = yield* loadMentionRow(params.tweetId, params.deps);
    if (
      !mentionRow &&
      params.mentionRecovery?.mentionText &&
      params.mentionRecovery?.twitterUserId &&
      params.mentionRecovery?.twitterHandle
    ) {
      yield* upsertMentionRow({
        deps: params.deps,
        tweetId: params.tweetId,
        mentionText: params.mentionRecovery.mentionText,
        inReplyToTweetId: params.mentionRecovery.inReplyToTweetId,
        userId: null,
        twitterUserId: params.mentionRecovery.twitterUserId,
        twitterHandle: params.mentionRecovery.twitterHandle,
      });

      mentionRow = yield* loadMentionRow(params.tweetId, params.deps);
      if (mentionRow) {
        yield* updateMentionRow(mentionRow.id, params.deps, {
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

    const user = yield* params.user;
    if (!user) {
      return;
    }

    yield* updateMentionRow(mentionId, params.deps, {
      user_id: user.id,
      status: params.status,
    });

    let targetLibraryId: string | null = null;
    if (params.targetContentEntityId) {
      const targetAttachResult =
        yield* attachTargetTweetContentEntityToUserWithRetry({
          deps: params.deps,
          userId: user.id,
          contentEntityId: params.targetContentEntityId,
        });
      targetLibraryId = targetAttachResult.libraryId;

      yield* updateMentionRow(mentionId, params.deps, {
        user_id: user.id,
        status: params.status,
        target_user_library_id: targetLibraryId,
      });
    }

    if (params.replyTweetId && params.replyText) {
      const replySaveResult = yield* saveReplyContentEntity({
        deps: params.deps,
        tweetId: params.replyTweetId,
        text: params.replyText,
        userId: user.id,
      });
      if (replySaveResult) {
        replyLibraryId = replySaveResult.libraryId;

        if (targetLibraryId) {
          yield* saveReplyReference({
            deps: params.deps,
            userId: user.id,
            sourceLibraryId: replySaveResult.libraryId,
            targetLibraryId,
          });
        }

        yield* updateMentionRow(mentionId, params.deps, {
          user_id: user.id,
          status: params.status,
          target_user_library_id: targetLibraryId,
          reply_user_library_id: replySaveResult.libraryId,
        });
      }
    }

    if (params.mentionRecovery) {
      const recoveredMentionRow = yield* upsertRecoveredMentionRow({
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
  });
}

export function replyToFirstMention(params: {
  deps: ProcessTwitterMentionDeps;
  tweetId: string;
  mentionRow: TwitterBotMentionRow;
  intent: TwitterBotMentionIntent;
  mentionText: string;
  targetTweetId: string;
  mentionTwitterUserId: string | null;
  mentionTwitterHandle: string | null;
  mentionTwitterName: string | null;
  outputLanguage: string;
  billingContext: OpenRouterBillingContext;
  timing: MentionReplyTiming;
}): Effect.Effect<ProcessTwitterMentionResult, unknown> {
  return Effect.gen(function* () {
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
      outputLanguage,
      billingContext,
      timing,
    } = params;

    if (!mentionTwitterUserId || !mentionTwitterHandle) {
      return yield* Effect.fail(
        new Error("Missing twitter user identity for first-mention fast path"),
      );
    }

    // The reply does not wait for the account. The runtime owns its creation, so
    // it finishes, and reports a failure once, for each result of the reply.
    const userFiber = yield* Effect.forkDetach(
      deps.mentionWorkflows.getOrCreateUser({
        twitterUserId: mentionTwitterUserId,
        twitterHandle: mentionTwitterHandle,
        twitterName: mentionTwitterName,
      }),
      { startImmediately: true },
    );
    schedulePostReplyFinalization(Effect.asVoid(Fiber.join(userFiber)), {
      tweetId,
      mentionId: mentionRow.id,
      backendSentry: deps.services.backendSentry,
      backgroundTask: deps.backgroundTask,
    });
    const replyFooter = buildDashboardFooter(mentionTwitterHandle);
    timing.targetTweetSaveStartedAt = Date.now();
    const fastPathTargetTweet = yield* startFirstMentionTargetTweetFastPath({
      deps: deps,
      tweetId: targetTweetId,
    });
    timing.transcriptAvailableAt = Date.now();

    let enrichedTargetTweetEntity = fastPathTargetTweet.enrichedTweetEntity;
    let transcriptGroups = extractTwitterVideoTranscriptGroups(
      enrichedTargetTweetEntity.media,
    );
    let hasReadyYoutubeMedia = hasReadyYoutubeMediaReference(
      enrichedTargetTweetEntity.media,
    );

    if (!transcriptGroups.length && !hasReadyYoutubeMedia) {
      yield* updateMentionRow(mentionRow.id, deps, {
        intent,
        status: "failed",
        reply_thread_tweet_ids: [],
        failure_reason: getMissingTranscriptFailureReason(
          enrichedTargetTweetEntity.media,
        ),
      });
      return {
        processed: true,
        status: "failed" as const,
      };
    }

    const { replyTweetIds, firstReplyText } =
      yield* buildAndPostTranscriptSourceThreads({
        deps: deps,
        mentionId: mentionRow.id,
        mentionTweetId: mentionRow.tweet_id,
        intent,
        targetContentEntityId: fastPathTargetTweet.contentEntityId,
        enrichedTweetEntity: enrichedTargetTweetEntity,
        transcriptGroups,
        footer: replyFooter,
        outputLanguage,
        billingContext,
      });
    timing.replyGeneratedAt = Date.now();
    timing.replyPostedAt = Date.now();
    const replyText = firstReplyText;

    yield* updateMentionRow(mentionRow.id, deps, {
      intent,
      status: "replied",
      reply_thread_tweet_ids: replyTweetIds,
      failure_reason: null,
    });
    const mentionRowForFinalization =
      yield* resolveFirstMentionRowForFinalization({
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
      });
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
          user: Fiber.await(userFiber).pipe(
            Effect.map((exit) => (Exit.isSuccess(exit) ? exit.value : null)),
          ),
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
      status: "replied" as const,
      replyTweetIds,
    };
  });
}

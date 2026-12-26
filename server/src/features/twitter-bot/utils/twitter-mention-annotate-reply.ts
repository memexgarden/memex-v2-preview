import { Effect } from "effect";
import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import type { ProcessTwitterMentionDeps } from "../logic/types";
import type {
  ProcessTwitterMentionResult,
  TwitterBotMentionIntent,
  TwitterBotMentionRow,
} from "../types";
import { callWrite } from "./bot-effects";
import { schedulePostReplyFinalization } from "./schedule-post-reply-finalization";
import {
  ensureMentionTweetEntity,
  saveReplyContentEntity,
  saveReplyReference,
  startFirstMentionTargetTweetFastPath,
} from "./twitter-mention-content-entities";
import { ensureValidUserLibraryId } from "./twitter-mention-library-entries";
import { getStandaloneAnnotateGuidanceReply } from "./twitter-mention-reply-text";
import type { MentionReplyTiming } from "./twitter-mention-reply-timing";
import { markReplyStarted, updateMentionRow } from "./twitter-mention-rows";

const MEMEX_WEB_ORIGIN = "https://memex.garden";

function ensureContributableTweetShareUrl(params: {
  deps: Pick<ProcessTwitterMentionDeps, "contentWorkflows">;
  userId: string;
  contentEntityId: string;
}): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const requestedAccessMode = "public_link_contribute" as const;
    const link = yield* callWrite(() =>
      params.deps.contentWorkflows.ensureSharedLibraryEntryLink(
        {
          contentId: params.contentEntityId,
          accessMode: requestedAccessMode,
        },
        params.userId,
      ),
    );

    if (link.accessMode !== requestedAccessMode) {
      yield* callWrite(() =>
        params.deps.contentWorkflows.updateSharedLibraryEntryLinkPermission(
          {
            sharedResourceId: link.sharedResourceId,
            permission: "collaborate",
          },
          params.userId,
        ),
      );
    }

    return `${MEMEX_WEB_ORIGIN}${buildSharedReadPath({
      contentId: params.contentEntityId,
      inviteToken: link.publicToken,
    })}`;
  });
}

function finalizeAnnotateMentionReply(params: {
  deps: Pick<
    ProcessTwitterMentionDeps,
    "contentWorkflows" | "mentionConfig" | "storage"
  >;
  mentionId: string;
  replyTweetId: string;
  replyText: string;
  userId: string;
  targetLibraryId?: string | null;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const replySaveResult = yield* saveReplyContentEntity({
      deps: params.deps,
      tweetId: params.replyTweetId,
      text: params.replyText,
      userId: params.userId,
    });

    if (replySaveResult && params.targetLibraryId) {
      yield* saveReplyReference({
        deps: params.deps,
        userId: params.userId,
        sourceLibraryId: replySaveResult.libraryId,
        targetLibraryId: params.targetLibraryId,
      });
    }

    yield* updateMentionRow(params.mentionId, params.deps, {
      user_id: params.userId,
      reply_user_library_id: replySaveResult?.libraryId ?? null,
    });
  });
}

export function replyToAnnotateMention(params: {
  deps: ProcessTwitterMentionDeps;
  tweetId: string;
  mentionRow: TwitterBotMentionRow;
  intent: TwitterBotMentionIntent;
  parentTweetId: string | null;
  initialMentionUserId: string | null;
  mentionTwitterUserId: string | null;
  mentionTwitterHandle: string | null;
  mentionTwitterName: string | null;
  timing: MentionReplyTiming;
}): Effect.Effect<ProcessTwitterMentionResult, unknown> {
  return Effect.gen(function* () {
    const {
      deps,
      tweetId,
      mentionRow,
      intent,
      parentTweetId,
      initialMentionUserId,
      mentionTwitterUserId,
      mentionTwitterHandle,
      mentionTwitterName,
      timing,
    } = params;

    if (!mentionTwitterUserId || !mentionTwitterHandle) {
      return yield* Effect.fail(
        new Error("Missing twitter user identity for annotate mention"),
      );
    }

    const resolveUserId = initialMentionUserId
      ? Effect.succeed(initialMentionUserId)
      : deps.mentionWorkflows
          .getOrCreateUser({
            twitterUserId: mentionTwitterUserId,
            twitterHandle: mentionTwitterHandle,
            twitterName: mentionTwitterName,
          })
          .pipe(Effect.map((user) => user.id));

    if (!parentTweetId) {
      const userId = yield* resolveUserId;
      const replyText = getStandaloneAnnotateGuidanceReply(
        deps.mentionConfig.botHandle,
      );
      yield* markReplyStarted(mentionRow.id, deps, intent);
      const reply = yield* deps.services.twitterBot.createPost({
        text: replyText,
        inReplyToTweetId: mentionRow.tweet_id,
      });
      const replyTweetIds = [reply.id];

      yield* updateMentionRow(mentionRow.id, deps, {
        intent,
        status: "replied",
        user_id: userId,
        target_user_library_id: null,
        reply_thread_tweet_ids: replyTweetIds,
        failure_reason: null,
      });
      schedulePostReplyFinalization(
        finalizeAnnotateMentionReply({
          deps: deps,
          mentionId: mentionRow.id,
          replyTweetId: reply.id,
          replyText,
          userId,
        }),
        {
          tweetId,
          mentionId: mentionRow.id,
          backendSentry: deps.services.backendSentry,
          backgroundTask: deps.backgroundTask,
        },
      );

      return {
        processed: true,
        status: "replied" as const,
        replyTweetIds,
      };
    }

    timing.targetTweetSaveStartedAt = Date.now();
    const saveTargetTweet: Effect.Effect<
      {
        contentEntityId: string;
        libraryId?: string;
      },
      unknown
    > = initialMentionUserId
      ? ensureMentionTweetEntity({
          deps: deps,
          tweetId: parentTweetId,
          userId: initialMentionUserId,
        })
      : startFirstMentionTargetTweetFastPath({
          deps: deps,
          tweetId: parentTweetId,
        });
    const [userId, savedTargetTweet] = yield* Effect.all(
      [resolveUserId, saveTargetTweet],
      { concurrency: "unbounded" },
    );

    const targetLibraryId = yield* ensureValidUserLibraryId({
      deps: deps,
      userId,
      contentEntityId: savedTargetTweet.contentEntityId,
      preferredLibraryId: savedTargetTweet.libraryId,
    });
    if (!targetLibraryId) {
      return yield* Effect.fail(
        new Error("Failed to attach annotatable tweet to the mention user"),
      );
    }

    yield* updateMentionRow(mentionRow.id, deps, {
      user_id: userId,
      target_user_library_id: targetLibraryId,
    });
    const shareUrl = yield* ensureContributableTweetShareUrl({
      deps: deps,
      userId,
      contentEntityId: savedTargetTweet.contentEntityId,
    });
    const replyText = `Annotate this post with Memex: ${shareUrl}`;
    yield* markReplyStarted(mentionRow.id, deps, intent);
    const reply = yield* deps.services.twitterBot.createPost({
      text: replyText,
      inReplyToTweetId: mentionRow.tweet_id,
    });
    const replyTweetIds = [reply.id];

    yield* updateMentionRow(mentionRow.id, deps, {
      intent,
      status: "replied",
      user_id: userId,
      target_user_library_id: targetLibraryId,
      reply_thread_tweet_ids: replyTweetIds,
      failure_reason: null,
    });
    schedulePostReplyFinalization(
      finalizeAnnotateMentionReply({
        deps: deps,
        mentionId: mentionRow.id,
        replyTweetId: reply.id,
        replyText,
        userId,
        targetLibraryId,
      }),
      {
        tweetId,
        mentionId: mentionRow.id,
        backendSentry: deps.services.backendSentry,
        backgroundTask: deps.backgroundTask,
      },
    );

    return {
      processed: true,
      status: "replied" as const,
      replyTweetIds,
    };
  });
}

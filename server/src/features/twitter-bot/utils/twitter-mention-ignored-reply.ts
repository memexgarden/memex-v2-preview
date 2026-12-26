import { Effect } from "effect";
import type { ProcessTwitterMentionDeps } from "../logic/types";
import type {
  ProcessTwitterMentionResult,
  TwitterBotMentionIntent,
  TwitterBotMentionRow,
} from "../types";
import { schedulePostReplyFinalization } from "./schedule-post-reply-finalization";
import { finalizeFirstMentionReply } from "./twitter-mention-first-reply";
import { getIgnoredIntentUsageReply } from "./twitter-mention-reply-text";
import type { MentionReplyTiming } from "./twitter-mention-reply-timing";
import { updateMentionRow } from "./twitter-mention-rows";

export function replyToIgnoredMention(params: {
  deps: ProcessTwitterMentionDeps;
  tweetId: string;
  mentionRow: TwitterBotMentionRow;
  intent: TwitterBotMentionIntent;
  mentionText: string;
  targetTweetId: string;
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
      mentionText,
      targetTweetId,
      initialMentionUserId,
      mentionTwitterUserId,
      mentionTwitterHandle,
      mentionTwitterName,
      timing,
    } = params;

    const shouldReplyWithUsageGuidance = !initialMentionUserId;
    let ignoredReplyTweetIds: string[] = [];
    let ignoredMentionUserId = initialMentionUserId;

    if (
      !mentionRow.user_id &&
      shouldReplyWithUsageGuidance &&
      mentionTwitterUserId &&
      mentionTwitterHandle &&
      typeof timing.replyPostedAt === "number"
    ) {
      const mentionUser = yield* deps.mentionWorkflows.getOrCreateUser({
        twitterUserId: mentionTwitterUserId,
        twitterHandle: mentionTwitterHandle,
        twitterName: mentionTwitterName,
      });
      ignoredMentionUserId = mentionUser.id;
      const usageReplyText = getIgnoredIntentUsageReply(
        deps.mentionConfig.botHandle,
      );
      const usageReply = yield* deps.services.twitterBot.createPost({
        text: usageReplyText,
        inReplyToTweetId: mentionRow.tweet_id,
      });
      ignoredReplyTweetIds = [usageReply.id];
      schedulePostReplyFinalization(
        finalizeFirstMentionReply({
          deps: deps,
          tweetId,
          mentionId: mentionRow.id,
          status: "ignored",
          replyTweetId: ignoredReplyTweetIds[0] ?? null,
          replyText: usageReplyText,
          replyPostedAt: timing.replyPostedAt,
          user: Effect.succeed(mentionUser),
          mentionRecovery: {
            mentionText,
            inReplyToTweetId: targetTweetId,
            twitterUserId: mentionTwitterUserId,
            twitterHandle: mentionTwitterHandle,
            intent,
            replyThreadTweetIds: ignoredReplyTweetIds,
            failureReason: null,
          },
        }),
        {
          tweetId,
          mentionId: mentionRow.id,
          backendSentry: deps.services.backendSentry,
          backgroundTask: deps.backgroundTask,
        },
      );
    }

    yield* updateMentionRow(mentionRow.id, deps, {
      intent,
      status: "ignored",
      user_id: ignoredMentionUserId,
      reply_user_library_id: null,
      reply_thread_tweet_ids: ignoredReplyTweetIds,
      failure_reason: null,
    });

    return {
      processed: true,
      status: "ignored" as const,
      ...(ignoredReplyTweetIds.length > 0
        ? {
            replyTweetIds: ignoredReplyTweetIds,
          }
        : {}),
    };
  });
}

import { Effect } from "effect";
import type { ProcessTwitterMentionDeps } from "../logic/types";
import type {
  ProcessTwitterMentionInput,
  ProcessTwitterMentionResult,
  TwitterBotMentionIntent,
  TwitterBotMentionRow,
} from "../types";
import { normalizeString } from "./normalize-string";

type MentionRowDeps = Pick<ProcessTwitterMentionDeps, "storage">;

export function loadMentionRow(
  tweetId: string,
  deps: MentionRowDeps,
): Effect.Effect<TwitterBotMentionRow | null, unknown> {
  return deps.storage.twitterBot.loadMention(tweetId);
}

export function getMentionShortCircuitResult(
  mentionRow: TwitterBotMentionRow,
): ProcessTwitterMentionResult | null {
  if (
    mentionRow.status === "replied" &&
    mentionRow.reply_thread_tweet_ids.length > 0
  ) {
    return {
      processed: true,
      status: mentionRow.status,
      replyTweetIds: mentionRow.reply_thread_tweet_ids,
    };
  }

  if (mentionRow.status === "ignored" || mentionRow.status === "failed") {
    return {
      processed: true,
      status: mentionRow.status,
      replyTweetIds: mentionRow.reply_thread_tweet_ids,
    };
  }

  if (mentionRow.status === "processing") {
    return {
      processed: false,
      status: mentionRow.status,
    };
  }

  return null;
}

export function updateMentionRow(
  mentionId: string,
  deps: MentionRowDeps,
  updates: Partial<{
    intent: TwitterBotMentionIntent;
    status: TwitterBotMentionRow["status"];
    target_user_library_id: string | null;
    reply_user_library_id: string | null;
    reply_thread_tweet_ids: string[];
    failure_reason: string | null;
    user_id: string | null;
    twitter_user_id: string | null;
    twitter_handle: string | null;
  }>,
): Effect.Effect<void, unknown> {
  return deps.storage.twitterBot.updateMention(mentionId, updates);
}

/**
 * The intent of a mention in progress says that its reply may be on X. A later
 * run must not post that reply again.
 */
export function markReplyStarted(
  mentionId: string,
  deps: MentionRowDeps,
  intent: TwitterBotMentionIntent,
): Effect.Effect<void, unknown> {
  return updateMentionRow(mentionId, deps, { intent });
}

export function upsertMentionRow(params: {
  deps: MentionRowDeps;
  tweetId: string;
  mentionText: string;
  inReplyToTweetId?: string | null;
  userId?: string | null;
  twitterUserId: string;
  twitterHandle: string;
}): Effect.Effect<void, unknown> {
  const upsertPayload: {
    tweet_id: string;
    mention_text: string;
    in_reply_to_tweet_id: string | null;
    twitter_user_id: string;
    twitter_handle: string;
    status: "received";
    failure_reason: null;
    user_id?: string | null;
  } = {
    tweet_id: params.tweetId,
    mention_text: params.mentionText,
    in_reply_to_tweet_id: params.inReplyToTweetId ?? null,
    twitter_user_id: params.twitterUserId,
    twitter_handle: params.twitterHandle,
    status: "received",
    failure_reason: null,
  };

  if (params.userId !== undefined) {
    upsertPayload.user_id = params.userId;
  }

  return params.deps.storage.twitterBot.upsertMention(upsertPayload);
}

export function upsertRecoveredMentionRow(params: {
  deps: MentionRowDeps;
  tweetId: string;
  mentionText: string;
  inReplyToTweetId?: string | null;
  userId?: string | null;
  twitterUserId: string;
  twitterHandle: string;
  intent?: TwitterBotMentionIntent;
  status: TwitterBotMentionRow["status"];
  replyThreadTweetIds?: string[];
  failureReason?: string | null;
  targetUserLibraryId?: string | null;
  replyUserLibraryId?: string | null;
}): Effect.Effect<TwitterBotMentionRow | null, unknown> {
  return params.deps.storage.twitterBot
    .upsertMention({
      tweet_id: params.tweetId,
      mention_text: params.mentionText,
      in_reply_to_tweet_id: params.inReplyToTweetId ?? null,
      twitter_user_id: params.twitterUserId,
      twitter_handle: params.twitterHandle,
      user_id: params.userId ?? null,
      intent: params.intent ?? null,
      status: params.status,
      reply_thread_tweet_ids: params.replyThreadTweetIds ?? [],
      failure_reason: params.failureReason ?? null,
      target_user_library_id: params.targetUserLibraryId ?? null,
      reply_user_library_id: params.replyUserLibraryId ?? null,
    })
    .pipe(Effect.andThen(loadMentionRow(params.tweetId, params.deps)));
}

function createMentionRowIfMissing(params: {
  deps: MentionRowDeps;
  tweetId: string;
  mentionText: string;
  inReplyToTweetId?: string | null;
  twitterUserId: string;
  twitterHandle: string;
  userId?: string | null;
}): Effect.Effect<void, unknown> {
  const upsertPayload: {
    tweet_id: string;
    mention_text: string;
    in_reply_to_tweet_id: string | null;
    twitter_user_id: string;
    twitter_handle: string;
    status: "received";
    failure_reason: null;
    user_id?: string | null;
  } = {
    tweet_id: params.tweetId,
    mention_text: params.mentionText,
    in_reply_to_tweet_id: params.inReplyToTweetId ?? null,
    twitter_user_id: params.twitterUserId,
    twitter_handle: params.twitterHandle,
    status: "received",
    failure_reason: null,
  };

  if (params.userId !== undefined) {
    upsertPayload.user_id = params.userId;
  }

  return params.deps.storage.twitterBot.upsertMention(upsertPayload, {
    ignoreDuplicates: true,
  });
}

export function tryClaimMentionForProcessing(
  tweetId: string,
  deps: MentionRowDeps,
): Effect.Effect<TwitterBotMentionRow | null, unknown> {
  return deps.storage.twitterBot.claimMentionForProcessing(tweetId);
}

export function resetStaleProcessingMention(params: {
  deps: MentionRowDeps;
  mentionRow: TwitterBotMentionRow & { updated_at: string };
}): Effect.Effect<TwitterBotMentionRow | null, unknown> {
  return params.deps.storage.twitterBot.resetMentionForProcessing({
    mentionId: params.mentionRow.id,
    updatedAt: params.mentionRow.updated_at,
  });
}

export function createMentionRowFromPayload(
  payload: ProcessTwitterMentionInput,
  deps: MentionRowDeps,
  tweetId: string,
): Effect.Effect<boolean, unknown> {
  const mentionText = normalizeString(payload.mentionText);
  const twitterUserId = normalizeString(payload.twitterUserId);
  const twitterHandle = normalizeString(payload.twitterHandle);

  if (!mentionText || !twitterUserId || !twitterHandle) {
    return Effect.succeed(false);
  }

  return createMentionRowIfMissing({
    deps,
    tweetId,
    mentionText,
    inReplyToTweetId: payload.inReplyToTweetId,
    twitterUserId,
    twitterHandle,
    userId: null,
  }).pipe(Effect.as(true));
}

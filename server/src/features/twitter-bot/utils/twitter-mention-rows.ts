import type { ProcessTwitterMentionDeps } from "../logic/types";
import type {
  ProcessTwitterMentionInput,
  ProcessTwitterMentionResult,
  TwitterBotMentionIntent,
  TwitterBotMentionRow,
} from "../types";
import { normalizeString } from "./normalize-string";

type MentionRowDeps = Pick<ProcessTwitterMentionDeps, "storage">;

export async function loadMentionRow(
  tweetId: string,
  deps: MentionRowDeps,
): Promise<TwitterBotMentionRow | null> {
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

export async function updateMentionRow(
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
): Promise<void> {
  await deps.storage.twitterBot.updateMention(mentionId, updates);
}

export async function upsertMentionRow(params: {
  deps: MentionRowDeps;
  tweetId: string;
  mentionText: string;
  inReplyToTweetId?: string | null;
  userId?: string | null;
  twitterUserId: string;
  twitterHandle: string;
}): Promise<void> {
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

  await params.deps.storage.twitterBot.upsertMention(upsertPayload);
}

export async function upsertRecoveredMentionRow(params: {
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
}): Promise<TwitterBotMentionRow | null> {
  await params.deps.storage.twitterBot.upsertMention({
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
  });

  return loadMentionRow(params.tweetId, params.deps);
}

async function createMentionRowIfMissing(params: {
  deps: MentionRowDeps;
  tweetId: string;
  mentionText: string;
  inReplyToTweetId?: string | null;
  twitterUserId: string;
  twitterHandle: string;
  userId?: string | null;
}): Promise<void> {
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

  await params.deps.storage.twitterBot.upsertMention(upsertPayload, {
    ignoreDuplicates: true,
  });
}

export async function tryClaimMentionForProcessing(
  tweetId: string,
  deps: MentionRowDeps,
): Promise<TwitterBotMentionRow | null> {
  return deps.storage.twitterBot.claimMentionForProcessing(tweetId);
}

export async function resetStaleProcessingMention(params: {
  deps: MentionRowDeps;
  mentionRow: TwitterBotMentionRow & { updated_at: string };
}): Promise<TwitterBotMentionRow | null> {
  return params.deps.storage.twitterBot.resetMentionForProcessing({
    mentionId: params.mentionRow.id,
    updatedAt: params.mentionRow.updated_at,
  });
}

export async function createMentionRowFromPayload(
  payload: ProcessTwitterMentionInput,
  deps: MentionRowDeps,
  tweetId: string,
): Promise<boolean> {
  const mentionText = normalizeString(payload.mentionText);
  const twitterUserId = normalizeString(payload.twitterUserId);
  const twitterHandle = normalizeString(payload.twitterHandle);

  if (!mentionText || !twitterUserId || !twitterHandle) {
    return false;
  }

  await createMentionRowIfMissing({
    deps,
    tweetId,
    mentionText,
    inReplyToTweetId: payload.inReplyToTweetId,
    twitterUserId,
    twitterHandle,
    userId: null,
  });

  return true;
}

import { buildSharedReadPath } from "@app/common/features/core/utils/content/shared-link-url";
import type { ProcessTwitterMentionDeps } from "../logic/types";
import type {
  ProcessTwitterMentionResult,
  TwitterBotMentionIntent,
  TwitterBotMentionRow,
} from "../types";
import { schedulePostReplyFinalization } from "./schedule-post-reply-finalization";
import {
  ensureMentionTweetEntity,
  saveReplyContentEntity,
  startFirstMentionTargetTweetFastPath,
} from "./twitter-mention-content-entities";
import { ensureValidUserLibraryId } from "./twitter-mention-library-entries";
import { getStandaloneAnnotateGuidanceReply } from "./twitter-mention-reply-text";
import type { MentionReplyTiming } from "./twitter-mention-reply-timing";
import { updateMentionRow } from "./twitter-mention-rows";

const MEMEX_WEB_ORIGIN = "https://memex.garden";

async function ensureContributableTweetShareUrl(params: {
  deps: Pick<ProcessTwitterMentionDeps, "contentWorkflows">;
  userId: string;
  contentEntityId: string;
}): Promise<string> {
  const requestedAccessMode = "public_link_contribute" as const;
  let link = await params.deps.contentWorkflows.ensureSharedLibraryEntryLink(
    {
      contentId: params.contentEntityId,
      accessMode: requestedAccessMode,
    },
    params.userId,
  );

  if (link.accessMode !== requestedAccessMode) {
    const updated =
      await params.deps.contentWorkflows.updateSharedLibraryEntryLinkPermission(
        {
          sharedResourceId: link.sharedResourceId,
          permission: "collaborate",
        },
        params.userId,
      );
    link = {
      ...link,
      accessMode: updated.accessMode,
    };
  }

  return `${MEMEX_WEB_ORIGIN}${buildSharedReadPath({
    contentId: params.contentEntityId,
    inviteToken: link.publicToken,
  })}`;
}

async function finalizeAnnotateMentionReply(params: {
  deps: Pick<
    ProcessTwitterMentionDeps,
    "contentWorkflows" | "mentionConfig" | "storage"
  >;
  mentionId: string;
  replyTweetId: string;
  replyText: string;
  userId: string;
  targetLibraryId?: string | null;
}): Promise<void> {
  const replySaveResult = await saveReplyContentEntity({
    deps: params.deps,
    tweetId: params.replyTweetId,
    text: params.replyText,
    userId: params.userId,
  });

  if (replySaveResult && params.targetLibraryId) {
    await params.deps.storage.pageInteractions.saveUserLibraryReference({
      userId: params.userId,
      sourceLibraryId: replySaveResult.libraryId,
      targetLibraryId: params.targetLibraryId,
    });
  }

  await updateMentionRow(params.mentionId, params.deps, {
    user_id: params.userId,
    reply_user_library_id: replySaveResult?.libraryId ?? null,
  });
}

export async function replyToAnnotateMention(params: {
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
}): Promise<ProcessTwitterMentionResult> {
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
    throw new Error("Missing twitter user identity for annotate mention");
  }

  const userIdPromise = initialMentionUserId
    ? Promise.resolve(initialMentionUserId)
    : deps.mentionWorkflows
        .getOrCreateUser({
          twitterUserId: mentionTwitterUserId,
          twitterHandle: mentionTwitterHandle,
          twitterName: mentionTwitterName,
        })
        .then((user) => user.id);

  if (!parentTweetId) {
    const userId = await userIdPromise;
    const replyText = getStandaloneAnnotateGuidanceReply(
      deps.mentionConfig.botHandle,
    );
    const reply = await deps.services.twitterBot.createPost({
      text: replyText,
      inReplyToTweetId: mentionRow.tweet_id,
    });
    const replyTweetIds = [reply.id];

    await updateMentionRow(mentionRow.id, deps, {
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
      status: "replied",
      replyTweetIds,
    };
  }

  timing.targetTweetSaveStartedAt = Date.now();
  const targetTweetPromise: Promise<{
    contentEntityId: string;
    libraryId?: string;
  }> = initialMentionUserId
    ? ensureMentionTweetEntity({
        deps: deps,
        tweetId: parentTweetId,
        userId: initialMentionUserId,
      })
    : startFirstMentionTargetTweetFastPath({
        deps: deps,
        tweetId: parentTweetId,
      });
  const [userId, savedTargetTweet] = await Promise.all([
    userIdPromise,
    targetTweetPromise,
  ]);

  const targetLibraryId = await ensureValidUserLibraryId({
    deps: deps,
    userId,
    contentEntityId: savedTargetTweet.contentEntityId,
    preferredLibraryId: savedTargetTweet.libraryId,
  });
  if (!targetLibraryId) {
    throw new Error("Failed to attach annotatable tweet to the mention user");
  }

  await updateMentionRow(mentionRow.id, deps, {
    intent,
    user_id: userId,
    target_user_library_id: targetLibraryId,
  });
  const shareUrl = await ensureContributableTweetShareUrl({
    deps: deps,
    userId,
    contentEntityId: savedTargetTweet.contentEntityId,
  });
  const replyText = `Annotate this post with Memex: ${shareUrl}`;
  const reply = await deps.services.twitterBot.createPost({
    text: replyText,
    inReplyToTweetId: mentionRow.tweet_id,
  });
  const replyTweetIds = [reply.id];

  await updateMentionRow(mentionRow.id, deps, {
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
    status: "replied",
    replyTweetIds,
  };
}

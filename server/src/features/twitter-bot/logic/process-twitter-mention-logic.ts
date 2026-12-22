import { Logic } from "@app/common/features/core/logic/logic";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { TwitterProfileContentEntity } from "@app/common/features/page-interactions/types";
import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import {
  detectMentionIntent,
  isBareAnnotateMention,
} from "../utils/detect-mention-intent";
import type {
  ProcessTwitterMentionDeps,
  TwitterBotMentionLogicDeps,
} from "./types";
import { isStaleProcessingMention } from "../utils/is-stale-processing-mention";
import { schedulePostReplyFinalization } from "../utils/schedule-post-reply-finalization";
import type {
  ProcessTwitterMentionInput,
  ProcessTwitterMentionResult,
  TwitterBotMentionIntent,
  TwitterBotMentionRow,
  TwitterBotMentionRequestContext,
} from "../types";
import type { OpenRouterBillingContext } from "~/features/open-router/types";
import { hasReadyYoutubeMediaReference } from "../utils/process-twitter-mention-helpers";
import { normalizeString } from "../utils/normalize-string";
import {
  ensureMentionTweetEntity,
  loadMentionTweetEntity,
  loadMentionTweetEntityByExternalId,
  saveReplyContentEntity,
} from "../utils/twitter-mention-content-entities";
import { replyToAnnotateMention } from "../utils/twitter-mention-annotate-reply";
import { normalizeErrorMessage } from "../utils/twitter-mention-error-message";
import { replyToFirstMention } from "../utils/twitter-mention-first-reply";
import { replyToIgnoredMention } from "../utils/twitter-mention-ignored-reply";
import { createMentionReplyTiming } from "../utils/twitter-mention-reply-timing";
import { buildAndPostTranscriptSourceThreads } from "../utils/twitter-mention-reply-threads";
import { ensureValidUserLibraryId } from "../utils/twitter-mention-library-entries";
import {
  createMentionRowFromPayload,
  getMentionShortCircuitResult,
  loadMentionRow,
  resetStaleProcessingMention,
  tryClaimMentionForProcessing,
  updateMentionRow,
} from "../utils/twitter-mention-rows";
import { getMissingTranscriptFailureReason } from "../utils/twitter-mention-media-status";
import { buildDashboardFooter } from "../utils/twitter-mention-reply-text";

async function ensureMentionAuthorTwitterProfileEntity(params: {
  deps: Pick<ProcessTwitterMentionDeps, "contentWorkflows">;
  userId: string;
  twitterHandle: string;
}): Promise<void> {
  const now = Date.now();
  const deterministicProfileId = await mapSharedContentIdDeterministic({
    type: "twitterProfile",
    externalId: params.twitterHandle,
  });

  await params.deps.contentWorkflows.saveContentEntity(
    {
      data: {
        id: deterministicProfileId,
        type: "twitterProfile",
        external_id: params.twitterHandle,
        author_handle: params.twitterHandle,
        created_at: now,
        updated_at: now,
      } satisfies Partial<TwitterProfileContentEntity>,
      skipUserLibrary: true,
    },
    params.userId,
  );
}

async function processTwitterMention(
  payload: ProcessTwitterMentionInput,
  deps: ProcessTwitterMentionDeps,
): Promise<ProcessTwitterMentionResult> {
  const tweetId = normalizeString(payload.tweetId);
  if (!tweetId) {
    throw new Error("tweetId is required");
  }
  const timing = createMentionReplyTiming(payload.webhookStartedAt);
  const instrumentedDeps = deps;

  let mentionRow: TwitterBotMentionRow | null = null;
  let mentionText: string | null = null;
  let mentionTwitterUserId: string | null = null;
  let mentionTwitterHandle: string | null = null;
  let mentionTwitterName: string | null = null;
  let parentTweetId: string | null = null;
  let targetTweetId = tweetId;
  let claimMentionPromise: Promise<TwitterBotMentionRow | null> | null = null;

  try {
    mentionRow = await loadMentionRow(tweetId, instrumentedDeps);
    if (
      mentionRow &&
      isStaleProcessingMention(
        mentionRow,
        deps.mentionConfig.staleProcessingMentionThresholdMs,
      )
    ) {
      mentionRow =
        (await resetStaleProcessingMention({
          deps: instrumentedDeps,
          mentionRow,
        })) ?? mentionRow;
    }
    if (mentionRow) {
      const shortCircuitResult = getMentionShortCircuitResult(mentionRow);
      if (shortCircuitResult) {
        return shortCircuitResult;
      }
    }

    mentionText =
      mentionRow?.mention_text ?? normalizeString(payload.mentionText);
    if (!mentionText) {
      throw new Error("mentionText is required");
    }
    mentionTwitterUserId =
      mentionRow?.twitter_user_id ?? normalizeString(payload.twitterUserId);
    mentionTwitterHandle =
      mentionRow?.twitter_handle ?? normalizeString(payload.twitterHandle);
    mentionTwitterName = normalizeString(payload.twitterName);
    parentTweetId =
      mentionRow?.in_reply_to_tweet_id ??
      normalizeString(payload.inReplyToTweetId);
    targetTweetId = parentTweetId ?? tweetId;
    claimMentionPromise = (async (): Promise<TwitterBotMentionRow | null> => {
      if (!mentionRow) {
        const createdMentionRow = await createMentionRowFromPayload(
          payload,
          instrumentedDeps,
          tweetId,
        );
        if (!createdMentionRow) {
          return null;
        }
      }

      return tryClaimMentionForProcessing(tweetId, instrumentedDeps);
    })();
  } catch (error) {
    instrumentedDeps.services.backendSentry.captureException(error, {
      context: "twitter-bot:process-mention-pre-claim",
      extras: {
        tweetId,
        mentionId: mentionRow?.id,
        userId: mentionRow?.user_id,
      },
    });
    if (
      mentionRow &&
      (mentionRow.status === "received" || mentionRow.status === "processing")
    ) {
      await updateMentionRow(mentionRow.id, instrumentedDeps, {
        status: "failed",
        failure_reason: normalizeErrorMessage(error),
      });
    }
    deps.services.logger.error("Twitter bot mention processing failed", {
      tweetId,
      error,
    });
    return {
      processed: true,
      status: "failed",
    };
  }

  try {
    const claimedMentionRow = await claimMentionPromise;
    mentionRow =
      claimedMentionRow ?? (await loadMentionRow(tweetId, instrumentedDeps));
    if (!claimedMentionRow || !mentionRow) {
      const shortCircuitResult = mentionRow
        ? getMentionShortCircuitResult(mentionRow)
        : null;
      return (
        shortCircuitResult ?? {
          processed: false,
          status: mentionRow?.status ?? "missing",
        }
      );
    }

    if (
      !claimedMentionRow.user_id &&
      mentionTwitterUserId &&
      mentionTwitterHandle
    ) {
      const existingMentionUser =
        await deps.mentionWorkflows.resolveExistingUser({
          twitterUserId: mentionTwitterUserId,
          twitterHandle: mentionTwitterHandle,
        });
      if (existingMentionUser) {
        await updateMentionRow(mentionRow.id, instrumentedDeps, {
          user_id: existingMentionUser.id,
        });
        mentionRow = { ...mentionRow, user_id: existingMentionUser.id };
      }
    }
    const initialMentionUserId = mentionRow.user_id;

    let intent: TwitterBotMentionIntent = isBareAnnotateMention(
      mentionText,
      deps.mentionConfig.botHandle,
    )
      ? "annotate"
      : detectMentionIntent(mentionText);
    const billingContext: OpenRouterBillingContext = {
      billingScope: "content_entity_processing",
      processingJobId: tweetId,
    };
    const commandPromise =
      intent === "annotate"
        ? Promise.resolve({
            intent: "annotate" as const,
            outputLanguage: "English",
            billingContext,
          })
        : deps.mentionWorkflows
            .detectCommand({
              text: mentionText,
              billingContext,
            })
            .then((command) => ({
              ...command,
              billingContext,
            }));

    if (intent === "annotate") {
      return await replyToAnnotateMention({
        deps: instrumentedDeps,
        tweetId,
        mentionRow,
        intent,
        parentTweetId,
        initialMentionUserId,
        mentionTwitterUserId,
        mentionTwitterHandle,
        mentionTwitterName,
        timing,
      });
    }

    if (intent === "ignored") {
      const parsedCommand = await commandPromise;

      if (parsedCommand.intent !== "ignored") {
        intent = parsedCommand.intent;
      } else {
        return await replyToIgnoredMention({
          deps: instrumentedDeps,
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
        });
      }
    }

    if (!initialMentionUserId) {
      return await replyToFirstMention({
        deps: instrumentedDeps,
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
      });
    }

    timing.targetTweetSaveStartedAt = Date.now();
    const savedTargetTweetPromise = ensureMentionTweetEntity({
      deps: instrumentedDeps,
      tweetId: targetTweetId,
      userId: initialMentionUserId,
    }).then((savedTargetTweet) => {
      timing.transcriptAvailableAt = Date.now();
      return savedTargetTweet;
    });
    const [command, savedTargetTweet] = await Promise.all([
      commandPromise,
      savedTargetTweetPromise,
    ]);

    const replyFooter = buildDashboardFooter(mentionTwitterHandle);
    const targetLibraryId = await ensureValidUserLibraryId({
      deps: instrumentedDeps,
      userId: initialMentionUserId,
      contentEntityId: savedTargetTweet.contentEntityId,
      preferredLibraryId: savedTargetTweet.libraryId,
    });

    await updateMentionRow(mentionRow.id, instrumentedDeps, {
      target_user_library_id: targetLibraryId,
    });

    let enrichedTweetEntity =
      savedTargetTweet.enrichedTweetEntity ??
      (await loadMentionTweetEntity(
        savedTargetTweet.contentEntityId,
        instrumentedDeps,
      )) ??
      (await loadMentionTweetEntityByExternalId(
        targetTweetId,
        initialMentionUserId,
        instrumentedDeps,
      ));
    if (!enrichedTweetEntity) {
      throw new Error("Target tweet content entity disappeared");
    }

    let transcriptGroups = extractTwitterVideoTranscriptGroups(
      enrichedTweetEntity.media,
    );
    let hasReadyYoutubeMedia = hasReadyYoutubeMediaReference(
      enrichedTweetEntity.media,
    );

    if (!transcriptGroups.length && !hasReadyYoutubeMedia) {
      await updateMentionRow(mentionRow.id, instrumentedDeps, {
        intent,
        status: "failed",
        target_user_library_id: targetLibraryId,
        reply_user_library_id: null,
        reply_thread_tweet_ids: [],
        failure_reason: getMissingTranscriptFailureReason(
          enrichedTweetEntity.media,
        ),
      });

      return {
        processed: true,
        status: "failed",
      };
    }

    const { replyTweetIds, firstReplyText } =
      await buildAndPostTranscriptSourceThreads({
        deps: instrumentedDeps,
        mentionTweetId: mentionRow.tweet_id,
        intent,
        targetContentEntityId: savedTargetTweet.contentEntityId,
        enrichedTweetEntity,
        transcriptGroups,
        footer: replyFooter,
        outputLanguage: command.outputLanguage,
        billingContext: command.billingContext,
      });
    timing.replyGeneratedAt = Date.now();
    timing.replyPostedAt = Date.now();
    const replySaveResult = await saveReplyContentEntity({
      deps: instrumentedDeps,
      tweetId: replyTweetIds[0],
      text: firstReplyText,
      userId: initialMentionUserId,
    });
    if (replySaveResult && targetLibraryId) {
      await instrumentedDeps.storage.pageInteractions.saveUserLibraryReference({
        userId: initialMentionUserId,
        sourceLibraryId: replySaveResult.libraryId,
        targetLibraryId,
      });
    }

    await updateMentionRow(mentionRow.id, instrumentedDeps, {
      intent,
      status: "replied",
      target_user_library_id: targetLibraryId,
      reply_user_library_id: replySaveResult?.libraryId ?? null,
      reply_thread_tweet_ids: replyTweetIds,
      failure_reason: null,
    });

    if (mentionTwitterHandle) {
      schedulePostReplyFinalization(
        instrumentedDeps.storage.user
          .getUser(initialMentionUserId)
          .then((mentionUser) =>
            ensureMentionAuthorTwitterProfileEntity({
              deps: instrumentedDeps,
              userId: initialMentionUserId,
              twitterHandle: mentionUser?.twitterHandle ?? mentionTwitterHandle,
            }),
          )
          .catch((error) => {
            deps.services.logger.warn(
              "Failed to save twitter profile content entity for mention author",
              {
                tweetId,
                twitterHandle: mentionTwitterHandle,
                error,
              },
            );
          }),
        {
          tweetId,
          mentionId: mentionRow.id,
          backendSentry: instrumentedDeps.services.backendSentry,
          backgroundTask: deps.backgroundTask,
        },
      );
    }

    return {
      processed: true,
      status: "replied",
      replyTweetIds,
    };
  } catch (error) {
    if (!mentionRow) {
      mentionRow =
        (claimMentionPromise
          ? await claimMentionPromise.catch(() => null)
          : null) ?? (await loadMentionRow(tweetId, instrumentedDeps));
    }
    instrumentedDeps.services.backendSentry.captureException(error, {
      context: "twitter-bot:process-mention",
      extras: {
        tweetId,
        mentionId: mentionRow?.id,
        userId: mentionRow?.user_id,
      },
    });
    if (
      mentionRow &&
      (mentionRow.status === "received" || mentionRow.status === "processing")
    ) {
      await updateMentionRow(mentionRow.id, instrumentedDeps, {
        status: "failed",
        failure_reason: normalizeErrorMessage(error),
      });
    }
    deps.services.logger.error("Twitter bot mention processing failed", {
      tweetId,
      error,
    });
    return {
      processed: true,
      status: "failed",
    };
  }
}

export class ProcessTwitterMentionLogic extends Logic<
  TwitterBotMentionLogicDeps,
  Record<string, never>
> {
  constructor(deps: TwitterBotMentionLogicDeps) {
    super({ deps, initialState: {} });
  }

  async execute(params: {
    payload: ProcessTwitterMentionInput;
    context: TwitterBotMentionRequestContext;
  }): Promise<ProcessTwitterMentionResult> {
    // Require a stored mention. Processing reads its content and author from
    // the row and claims it by status. A stale claim can be reset.
    const tweetId = normalizeString(params.payload.tweetId);
    if (
      !tweetId ||
      !(await this.deps.storage.twitterBot.loadMention(tweetId))
    ) {
      return { processed: false, status: "missing" };
    }

    return processTwitterMention(
      {
        tweetId,
        twitterName: params.payload.twitterName,
        webhookStartedAt: params.payload.webhookStartedAt,
      },
      {
        ...this.deps,
        contentWorkflows: this.deps.bindContentWorkflows(params.context),
      },
    );
  }
}

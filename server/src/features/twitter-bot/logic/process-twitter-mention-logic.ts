import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { TwitterProfileContentEntity } from "@app/common/features/page-interactions/types";
import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import { call, callWrite, catchFailure } from "../utils/bot-effects";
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
  saveReplyReference,
} from "../utils/twitter-mention-content-entities";
import { replyToAnnotateMention } from "../utils/twitter-mention-annotate-reply";
import { normalizeErrorMessage } from "../utils/twitter-mention-error-message";
import { replyToFirstMention } from "../utils/twitter-mention-first-reply";
import { replyToIgnoredMention } from "../utils/twitter-mention-ignored-reply";
import {
  createMentionReplyTiming,
  type MentionReplyTiming,
} from "../utils/twitter-mention-reply-timing";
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

function ensureMentionAuthorTwitterProfileEntity(params: {
  deps: Pick<ProcessTwitterMentionDeps, "contentWorkflows">;
  userId: string;
  twitterHandle: string;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const now = Date.now();
    const deterministicProfileId = yield* call(() =>
      mapSharedContentIdDeterministic({
        type: "twitterProfile",
        externalId: params.twitterHandle,
      }),
    );

    yield* callWrite(() =>
      params.deps.contentWorkflows.saveContentEntity(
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
      ),
    );
  });
}

type MentionRequest = {
  mentionText: string;
  mentionTwitterUserId: string | null;
  mentionTwitterHandle: string | null;
  mentionTwitterName: string | null;
  parentTweetId: string | null;
};

type PreparedMention =
  { result: ProcessTwitterMentionResult } | { request: MentionRequest };

function processTwitterMention(
  payload: ProcessTwitterMentionInput & { tweetId: string },
  deps: ProcessTwitterMentionDeps,
): Effect.Effect<ProcessTwitterMentionResult, unknown> {
  const { tweetId } = payload;
  const timing = createMentionReplyTiming(payload.webhookStartedAt);
  let mentionRow: TwitterBotMentionRow | null = null;

  const markFailed = (
    error: unknown,
    context: string,
  ): Effect.Effect<ProcessTwitterMentionResult, unknown> =>
    Effect.gen(function* () {
      deps.services.backendSentry.captureException(error, {
        context,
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
        yield* updateMentionRow(mentionRow.id, deps, {
          status: "failed",
          failure_reason: normalizeErrorMessage(error),
        });
      }
      deps.services.logger.error("Twitter bot mention processing failed", {
        tweetId,
        error,
      });
      return { processed: true, status: "failed" as const };
    });

  const prepare: Effect.Effect<PreparedMention, unknown> = Effect.gen(
    function* () {
      mentionRow = yield* loadMentionRow(tweetId, deps);
      if (
        mentionRow &&
        isStaleProcessingMention(
          mentionRow,
          deps.mentionConfig.staleProcessingMentionThresholdMs,
        )
      ) {
        if (mentionRow.intent) {
          return yield* Effect.fail(
            new Error("The bot stopped while it posted its reply"),
          );
        }
        mentionRow =
          (yield* resetStaleProcessingMention({ deps, mentionRow })) ??
          mentionRow;
      }
      const result = mentionRow
        ? getMentionShortCircuitResult(mentionRow)
        : null;
      if (result) {
        return { result };
      }

      const mentionText =
        mentionRow?.mention_text ?? normalizeString(payload.mentionText);
      if (!mentionText) {
        return yield* Effect.fail(new Error("mentionText is required"));
      }
      const request: MentionRequest = {
        mentionText,
        mentionTwitterUserId:
          mentionRow?.twitter_user_id ?? normalizeString(payload.twitterUserId),
        mentionTwitterHandle:
          mentionRow?.twitter_handle ?? normalizeString(payload.twitterHandle),
        mentionTwitterName: normalizeString(payload.twitterName),
        parentTweetId:
          mentionRow?.in_reply_to_tweet_id ??
          normalizeString(payload.inReplyToTweetId),
      };
      return { request };
    },
  );

  const claimAndReply = (request: MentionRequest) =>
    Effect.gen(function* () {
      const canClaim =
        mentionRow !== null ||
        (yield* createMentionRowFromPayload(payload, deps, tweetId));
      const claimedRow = canClaim
        ? yield* tryClaimMentionForProcessing(tweetId, deps)
        : null;
      if (!claimedRow) {
        mentionRow = yield* loadMentionRow(tweetId, deps);
        return (
          (mentionRow ? getMentionShortCircuitResult(mentionRow) : null) ?? {
            processed: false,
            status: mentionRow?.status ?? ("missing" as const),
          }
        );
      }

      mentionRow = claimedRow;
      if (
        !claimedRow.user_id &&
        request.mentionTwitterUserId &&
        request.mentionTwitterHandle
      ) {
        const existingUser = yield* deps.mentionWorkflows.resolveExistingUser({
          twitterUserId: request.mentionTwitterUserId,
          twitterHandle: request.mentionTwitterHandle,
        });
        if (existingUser) {
          yield* updateMentionRow(claimedRow.id, deps, {
            user_id: existingUser.id,
          });
          mentionRow = { ...claimedRow, user_id: existingUser.id };
        }
      }

      return yield* replyToClaimedMention({
        deps,
        tweetId,
        mentionRow,
        request,
        timing,
      });
    });

  return Effect.gen(function* () {
    const prepared = yield* prepare.pipe(
      catchFailure((error) =>
        markFailed(error, "twitter-bot:process-mention-pre-claim").pipe(
          Effect.map((result) => ({ result })),
        ),
      ),
    );
    if ("result" in prepared) {
      return prepared.result;
    }

    return yield* claimAndReply(prepared.request).pipe(
      catchFailure((error) =>
        Effect.gen(function* () {
          mentionRow ??= yield* loadMentionRow(tweetId, deps);
          return yield* markFailed(error, "twitter-bot:process-mention");
        }),
      ),
    );
  });
}

function replyToClaimedMention(params: {
  deps: ProcessTwitterMentionDeps;
  tweetId: string;
  mentionRow: TwitterBotMentionRow;
  request: MentionRequest;
  timing: MentionReplyTiming;
}): Effect.Effect<ProcessTwitterMentionResult, unknown> {
  return Effect.gen(function* () {
    const { deps, tweetId, mentionRow, request, timing } = params;
    const {
      mentionText,
      mentionTwitterUserId,
      mentionTwitterHandle,
      mentionTwitterName,
      parentTweetId,
    } = request;
    const targetTweetId = parentTweetId ?? tweetId;
    const initialMentionUserId = mentionRow.user_id;

    if (isBareAnnotateMention(mentionText, deps.mentionConfig.botHandle)) {
      return yield* replyToAnnotateMention({
        deps,
        tweetId,
        mentionRow,
        intent: "annotate",
        parentTweetId,
        initialMentionUserId,
        mentionTwitterUserId,
        mentionTwitterHandle,
        mentionTwitterName,
        timing,
      });
    }

    const billingContext: OpenRouterBillingContext = {
      billingScope: "content_entity_processing",
      processingJobId: tweetId,
    };
    const { intent: commandIntent, outputLanguage } =
      yield* deps.mentionWorkflows.detectCommand({
        text: mentionText,
        billingContext,
      });
    const textIntent = detectMentionIntent(mentionText);
    const intent = textIntent === "ignored" ? commandIntent : textIntent;

    if (intent === "ignored") {
      return yield* replyToIgnoredMention({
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
      });
    }

    if (!initialMentionUserId) {
      return yield* replyToFirstMention({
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
      });
    }

    timing.targetTweetSaveStartedAt = Date.now();
    const savedTargetTweet = yield* ensureMentionTweetEntity({
      deps,
      tweetId: targetTweetId,
      userId: initialMentionUserId,
    });
    timing.transcriptAvailableAt = Date.now();

    const targetLibraryId = yield* ensureValidUserLibraryId({
      deps,
      userId: initialMentionUserId,
      contentEntityId: savedTargetTweet.contentEntityId,
      preferredLibraryId: savedTargetTweet.libraryId,
    });

    yield* updateMentionRow(mentionRow.id, deps, {
      target_user_library_id: targetLibraryId,
    });

    const enrichedTweetEntity =
      savedTargetTweet.enrichedTweetEntity ??
      (yield* loadMentionTweetEntity(savedTargetTweet.contentEntityId, deps)) ??
      (yield* loadMentionTweetEntityByExternalId(
        targetTweetId,
        initialMentionUserId,
        deps,
      ));
    if (!enrichedTweetEntity) {
      return yield* Effect.fail(
        new Error("Target tweet content entity disappeared"),
      );
    }

    const transcriptGroups = extractTwitterVideoTranscriptGroups(
      enrichedTweetEntity.media,
    );
    if (
      !transcriptGroups.length &&
      !hasReadyYoutubeMediaReference(enrichedTweetEntity.media)
    ) {
      yield* updateMentionRow(mentionRow.id, deps, {
        intent,
        status: "failed",
        target_user_library_id: targetLibraryId,
        reply_user_library_id: null,
        reply_thread_tweet_ids: [],
        failure_reason: getMissingTranscriptFailureReason(
          enrichedTweetEntity.media,
        ),
      });

      return { processed: true, status: "failed" };
    }

    const { replyTweetIds, firstReplyText } =
      yield* buildAndPostTranscriptSourceThreads({
        deps,
        mentionId: mentionRow.id,
        mentionTweetId: mentionRow.tweet_id,
        intent,
        targetContentEntityId: savedTargetTweet.contentEntityId,
        enrichedTweetEntity,
        transcriptGroups,
        footer: buildDashboardFooter(mentionTwitterHandle),
        outputLanguage,
        billingContext,
      });
    timing.replyGeneratedAt = Date.now();
    timing.replyPostedAt = Date.now();
    const replySaveResult = yield* saveReplyContentEntity({
      deps,
      tweetId: replyTweetIds[0],
      text: firstReplyText,
      userId: initialMentionUserId,
    });
    if (replySaveResult && targetLibraryId) {
      yield* saveReplyReference({
        deps,
        userId: initialMentionUserId,
        sourceLibraryId: replySaveResult.libraryId,
        targetLibraryId,
      });
    }

    yield* updateMentionRow(mentionRow.id, deps, {
      intent,
      status: "replied",
      target_user_library_id: targetLibraryId,
      reply_user_library_id: replySaveResult?.libraryId ?? null,
      reply_thread_tweet_ids: replyTweetIds,
      failure_reason: null,
    });

    if (mentionTwitterHandle) {
      schedulePostReplyFinalization(
        call(() => deps.storage.user.getUser(initialMentionUserId)).pipe(
          Effect.flatMap((mentionUser) =>
            ensureMentionAuthorTwitterProfileEntity({
              deps,
              userId: initialMentionUserId,
              twitterHandle: mentionUser?.twitterHandle ?? mentionTwitterHandle,
            }),
          ),
          Effect.catch((error) =>
            Effect.sync(() =>
              deps.services.logger.warn(
                "Failed to save twitter profile content entity for mention author",
                { tweetId, twitterHandle: mentionTwitterHandle, error },
              ),
            ),
          ),
        ),
        {
          tweetId,
          mentionId: mentionRow.id,
          backendSentry: deps.services.backendSentry,
          backgroundTask: deps.backgroundTask,
        },
      );
    }

    return { processed: true, status: "replied", replyTweetIds };
  });
}

export class ProcessTwitterMentionLogic extends Logic<
  TwitterBotMentionLogicDeps,
  Record<string, never>
> {
  constructor(deps: TwitterBotMentionLogicDeps) {
    super({ deps, initialState: {} });
  }

  execute(params: {
    payload: ProcessTwitterMentionInput;
    context: TwitterBotMentionRequestContext;
  }): Effect.Effect<ProcessTwitterMentionResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      // Require a stored mention. Processing reads its content and author from
      // the row and claims it by status. A stale claim can be reset.
      const tweetId = normalizeString(params.payload.tweetId);
      if (
        !tweetId ||
        !(yield* this.deps.storage.twitterBot.loadMention(tweetId))
      ) {
        return { processed: false, status: "missing" as const };
      }

      return yield* processTwitterMention(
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
    });
  }
}

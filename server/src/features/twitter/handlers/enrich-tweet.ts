import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { attempt, databaseStep } from "../../core/utils/attempt";
import { preserveLatestVideoEnrichment } from "../../core/utils/preserve-latest-video-enrichment";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeTwitterMediaEntries } from "@app/common/features/core/utils/social-media/twitter-media";
import { saveLinkedTweetArticles } from "../utils/save-linked-tweet-articles";
import { hasMissingTwitterVideoTranscripts } from "../utils/enrich-tweet-videos-with-transcripts";
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import {
  runEnrichment,
  type EnrichContentResult,
  type EnrichmentPlan,
  type EnrichmentStopOptions,
  type RecoverableEnrichContentOutput,
} from "../../core/utils/deferred-enrichment";
import type { TwitterVideoTranscriptResult } from "../logic/twitter-video-transcript-logic";
import type { TwitterContentEnrichmentCollaborators } from "../utils/content-enrichment";
import type { SaveContentProvider } from "@app/common/features/page-interactions/handlers/types";
import { toTwitterMetadata } from "./enrich-tweet-helpers";
import {
  analyzeTweetImageDescriptions,
  hasPendingTwitterImageDescriptions,
  persistTweetMediaAssets,
} from "../utils/tweet-image-enrichment";
import {
  enrichTweetAuthorAvatar,
  ensureMentionedTwitterProfilesSaved,
  ensureTwitterProfileSaved,
} from "../utils/tweet-profile-enrichment";
import {
  enrichTweetTranscripts,
  getTranscriptEligibleEntries,
  mergeTweetMedia,
} from "../utils/tweet-transcript-enrichment";

type EnrichTweetInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
  skipMediaTranscription?: boolean;
  skipBilling?: boolean;
  provider?: SaveContentProvider;
  processingRequestId?: string;
};

type TweetMedia = TweetContentEntity["media"];

function buildTweetOutput(params: {
  rowId: string;
  externalId: string | null;
  metadata: Partial<TweetContentEntity>;
  updated: boolean;
  success: boolean;
  message?: string;
  includeEntity?: boolean;
  recoverableError?: RecoverableEnrichContentOutput["recoverableError"];
}): RecoverableEnrichContentOutput {
  return {
    success: params.success,
    updated: params.updated,
    message: params.message,
    ...(params.recoverableError
      ? { recoverableError: params.recoverableError }
      : {}),
    ...(params.includeEntity
      ? {
          entity: {
            ...params.metadata,
            ...(params.externalId ? { external_id: params.externalId } : {}),
            id: params.rowId,
            type: "twitter",
          } as TweetContentEntity,
        }
      : {}),
  };
}

function storeTweetMedia(
  deps: FunctionHandlerDeps,
  contentEntityId: string,
  media: TweetMedia,
): Effect.Effect<void, unknown> {
  return databaseStep(async () =>
    deps.storage.pageInteractions.patchContentEntityMetadata({
      contentEntityId,
      patch: { media },
    }),
  ).pipe(Effect.asVoid);
}

/** Keeps a transcript that another run stored in the meantime. */
function storeLatestTweetMedia(
  deps: FunctionHandlerDeps,
  contentEntityId: string,
  media: TweetMedia,
): Effect.Effect<void, unknown> {
  return databaseStep(async () =>
    deps.storage.twitter.getTweetMetadata(contentEntityId),
  ).pipe(
    Effect.flatMap((latest) =>
      storeTweetMedia(
        deps,
        contentEntityId,
        preserveLatestVideoEnrichment({
          latestMedia: normalizeTwitterMediaEntries(toTwitterMetadata(latest)),
          nextMedia: media,
        }),
      ),
    ),
  );
}

function summarizeTweetVideos(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  entityId: string;
  media: TweetMedia;
  userId: string | null;
  processingRequestId?: string;
}) {
  const { deps, contentEnrichment, entityId, userId } = params;
  return attempt(async (signal) =>
    contentEnrichment.enrichVideoMediaSummaries({
      signal,
      contentSummaryWorkflow: deps.contentSummaryWorkflow,
      contentBodies: deps.storage.contentBodies,
      userId,
      media: params.media,
      onError: async (error, context) => {
        contentEnrichment.reportAsyncEnrichmentIssue({
          backendSentry: deps.services.backendSentry,
          error,
          contentType: "twitter",
          stage: "generate-video-summary",
          userId,
          entityId,
          extras: {
            mediaIndex: context.mediaIndex,
            language: context.language,
          },
        });
        await deps.contentProcessingWorkflow.recordSummaryAiConnectionUnavailable(
          {
            deps,
            requestId: params.processingRequestId,
            contentEntityId: entityId,
            error,
          },
        );
      },
    }),
  );
}

function toRecoverableError(
  errors: string[],
): RecoverableEnrichContentOutput["recoverableError"] {
  return errors.length > 0
    ? { stage: "twitter-media-enrichment", message: errors.join("; ") }
    : undefined;
}

export async function enrichTweet(
  payload: EnrichTweetInput & { waitForEnrichment: true },
  deps: FunctionHandlerDeps,
  contentEnrichment: TwitterContentEnrichmentCollaborators,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentResult>;
export async function enrichTweet(
  payload: EnrichTweetInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: TwitterContentEnrichmentCollaborators,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentOutput>;
export async function enrichTweet(
  payload: EnrichTweetInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: TwitterContentEnrichmentCollaborators,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentResult> {
  return runEnrichment(
    prepareTweetEnrichment(payload, deps, contentEnrichment),
    {
      waitForEnrichment: payload.waitForEnrichment,
      ...options,
      createResult: contentEnrichment.createDeferredEnrichContentResult,
    },
  );
}

function prepareTweetEnrichment(
  payload: EnrichTweetInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: TwitterContentEnrichmentCollaborators,
): Effect.Effect<EnrichContentOutput | EnrichmentPlan, unknown> {
  return Effect.gen(function* () {
    const entityId = payload.entity_id?.trim();
    if (!entityId) {
      return {
        success: true,
        updated: false,
        message: "No-op: missing entity_id",
      };
    }

    const row = yield* attempt(async () =>
      deps.storage.twitter.getTweetContentEntity(entityId),
    );
    if (!row || row.type !== "twitter") {
      return {
        success: true,
        updated: false,
        message: "No-op: Twitter entity not found",
      };
    }

    const metadata = toTwitterMetadata(row.metadata);
    const currentMedia = normalizeTwitterMediaEntries(metadata);
    const needsVideoTranscripts =
      payload.skipMediaTranscription !== true &&
      hasMissingTwitterVideoTranscripts(currentMedia);
    const needsImageDescriptions =
      hasPendingTwitterImageDescriptions(currentMedia);
    const needsPaidWork = needsVideoTranscripts || needsImageDescriptions;

    const billingUserId =
      payload.skipBilling !== true && needsPaidWork
        ? yield* attempt(async () =>
            deps.contentBillingWorkflow.resolveBillingUserIdForEntity({
              deps,
              rowUserId: row.user_id,
            }),
          )
        : null;
    if (
      billingUserId &&
      !(yield* attempt(async () =>
        deps.contentBillingWorkflow.hasUsageBalanceToStartStep(
          deps.storage,
          billingUserId,
          CLIENT_ACTION_MIN_START_USAGE_MICROS,
        ),
      ))
    ) {
      return {
        success: true,
        updated: false,
        message:
          deps.contentBillingWorkflow.PROCESSING_INSUFFICIENT_CREDITS_MESSAGE,
      };
    }

    const common = { deps, contentEnrichment, entityId: row.id };
    // The transcripts need the profiles only when speakers have no names.
    const mentionedProfiles = yield* Effect.cached(
      ensureMentionedTwitterProfilesSaved({
        ...common,
        metadata,
        userId: billingUserId ?? deps.userId,
        provider: payload.provider,
      }),
    );
    const unchangedVideos: TwitterVideoTranscriptResult = {
      videos: getTranscriptEligibleEntries(currentMedia),
      updated: false,
    };
    const [transcripts, images, mentioned] = yield* Effect.all(
      [
        needsVideoTranscripts
          ? enrichTweetTranscripts({
              ...common,
              externalId: row.external_id,
              failOnVideoTranscriptError: payload.waitForEnrichment === true,
              media: currentMedia,
              metadata,
              mentionedProfiles,
              billingUserId,
              provider: payload.provider,
              processingRequestId: payload.processingRequestId,
            }).pipe(
              Effect.catch((error) =>
                Effect.succeed({ ...unchangedVideos, failure: { error } }),
              ),
            )
          : Effect.succeed(unchangedVideos),
        needsImageDescriptions
          ? analyzeTweetImageDescriptions({ ...common, media: currentMedia })
          : Effect.succeed({ media: currentMedia, updated: false }),
        mentionedProfiles,
      ],
      { concurrency: "unbounded" },
    );

    const media = mergeTweetMedia({
      baseMedia: currentMedia,
      imageMedia: images.media,
      transcriptVideos: transcripts.videos,
    });
    const mediaUpdated = transcripts.updated || images.updated;
    const storeMedia = mediaUpdated
      ? storeTweetMedia(deps, row.id, media)
      : Effect.void;
    if (transcripts.failure) {
      // The next try pays only for what is still missing.
      yield* storeMedia;
      return yield* Effect.fail(transcripts.failure.error);
    }

    const errors: string[] = [];
    if (
      hasPendingTwitterImageDescriptions(media, {
        includeVideoThumbnails: false,
      })
    ) {
      errors.push("Twitter media description enrichment is still incomplete");
    }
    if (
      payload.skipMediaTranscription !== true &&
      hasMissingTwitterVideoTranscripts(media)
    ) {
      errors.push("Twitter video transcript enrichment is still incomplete");
    }

    const enriched: Partial<TweetContentEntity> = { ...metadata, media };
    const hasMissingSummaries =
      contentEnrichment.hasMissingVideoMediaSummaries(media);
    let isUpdated = mediaUpdated || mentioned.updated;

    const required = Effect.gen(function* () {
      yield* storeMedia;
      const [isNewProfile, articles] = yield* Effect.all(
        [
          ensureTwitterProfileSaved({
            deps,
            metadata: enriched,
            provider: payload.provider,
          }),
          saveLinkedTweetArticles({ deps, tweetId: row.id, tweet: metadata }),
        ],
        { concurrency: "unbounded" },
      );
      isUpdated ||= isNewProfile || articles.updated;
      const hasWork = isUpdated || hasMissingSummaries;
      const requiredErrors = articles.failed
        ? [
            ...errors,
            `Could not index ${articles.failed} linked ${articles.failed === 1 ? "article" : "articles"}`,
          ]
        : errors;
      const noWorkMessage = needsPaidWork
        ? "No-op: tweet enrichment unavailable"
        : "No-op: tweet already enriched";

      return buildTweetOutput({
        rowId: row.id,
        externalId: row.external_id,
        metadata: enriched,
        updated: hasWork,
        success: true,
        message:
          requiredErrors.length > 0
            ? requiredErrors.join("; ")
            : hasWork
              ? undefined
              : noWorkMessage,
        // An article that is not saved does not make the tweet incomplete.
        recoverableError:
          errors.length > 0 ? toRecoverableError(requiredErrors) : undefined,
        includeEntity: payload.waitForEnrichment,
      });
    });

    const background = (requiredOutput: EnrichContentOutput) =>
      Effect.gen(function* () {
        const summaries = yield* summarizeTweetVideos({
          ...common,
          media,
          userId: billingUserId ?? deps.userId,
          processingRequestId: payload.processingRequestId,
        });
        // Stores the paid summaries before the asset uploads, which can fail.
        if (summaries.updated) {
          yield* storeLatestTweetMedia(deps, row.id, summaries.media);
        }
        const [imageErrors, hasNewAvatar] = yield* Effect.all(
          [
            persistTweetMediaAssets({
              ...common,
              media: summaries.media,
              userId: billingUserId,
            }),
            enrichTweetAuthorAvatar({
              ...common,
              userId: billingUserId,
              authorHandle: metadata.author_handle,
              provider: payload.provider,
            }),
          ],
          { concurrency: "unbounded" },
        );

        const completionErrors = [...errors, ...imageErrors];
        if (summaries.missingSummaries) {
          completionErrors.push(
            "Twitter video summary enrichment is still incomplete",
          );
        }
        return buildTweetOutput({
          rowId: row.id,
          externalId: row.external_id,
          metadata: enriched,
          updated:
            isUpdated ||
            summaries.updated ||
            hasNewAvatar ||
            imageErrors.length > 0,
          success: true,
          message:
            completionErrors.length > 0
              ? completionErrors.join("; ")
              : hasNewAvatar
                ? undefined
                : requiredOutput.message,
          recoverableError: toRecoverableError(completionErrors),
        });
      });

    return { required, background };
  });
}

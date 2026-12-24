import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { preserveLatestVideoEnrichment } from "../../core/utils/preserve-latest-video-enrichment";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeTwitterMediaEntries } from "@app/common/features/core/utils/social-media/twitter-media";
import { saveLinkedTweetArticles } from "../utils/save-linked-tweet-articles";
import { hasMissingTwitterVideoTranscripts } from "../utils/enrich-tweet-videos-with-transcripts";
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import type {
  EnrichContentResult,
  RecoverableEnrichContentOutput,
} from "../../core/utils/deferred-enrichment";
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
  mergeTweetMedia,
  type TranscriptEligibleTwitterMediaEntry,
} from "../utils/tweet-transcript-enrichment";

type EnrichTweetInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
  skipMediaTranscription?: boolean;
  skipBilling?: boolean;
  provider?: SaveContentProvider;
  processingRequestId?: string;
};

async function loadLatestTweetMedia(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
}): Promise<TweetContentEntity["media"]> {
  const metadata = await params.deps.storage.twitter.getTweetMetadata(
    params.entityId,
  );

  return normalizeTwitterMediaEntries(
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? metadata
      : {},
  );
}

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

export async function enrichTweet(
  payload: EnrichTweetInput & { waitForEnrichment: true },
  deps: FunctionHandlerDeps,
  contentEnrichment: TwitterContentEnrichmentCollaborators,
): Promise<EnrichContentResult>;
export async function enrichTweet(
  payload: EnrichTweetInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: TwitterContentEnrichmentCollaborators,
): Promise<EnrichContentOutput>;
export async function enrichTweet(
  payload: EnrichTweetInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: TwitterContentEnrichmentCollaborators,
): Promise<EnrichContentResult> {
  const entityId = payload.entity_id?.trim();
  if (!entityId) {
    return {
      success: true,
      updated: false,
      message: "No-op: missing entity_id",
    };
  }

  const row = await deps.storage.twitter.getTweetContentEntity(entityId);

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
  const skipBilling = payload.skipBilling === true;

  const billingUserId =
    !skipBilling && (needsVideoTranscripts || needsImageDescriptions)
      ? await deps.contentBillingWorkflow.resolveBillingUserIdForEntity({
          deps,
          rowUserId: row.user_id,
        })
      : null;

  if (
    billingUserId &&
    (needsVideoTranscripts || needsImageDescriptions) &&
    !(await deps.contentBillingWorkflow.hasUsageBalanceToStartStep(
      deps.storage,
      billingUserId,
      CLIENT_ACTION_MIN_START_USAGE_MICROS,
    ))
  ) {
    return {
      success: true,
      updated: false,
      message:
        deps.contentBillingWorkflow.PROCESSING_INSUFFICIENT_CREDITS_MESSAGE,
    };
  }

  const mentionedTwitterProfilesPromise = ensureMentionedTwitterProfilesSaved({
    deps,
    contentEnrichment,
    metadata,
    entityId: row.id,
    userId: billingUserId ?? deps.userId,
    provider: payload.provider,
  });

  const [transcriptEnrichment, imageEnrichment, mentionedTwitterProfiles] =
    await Promise.all([
      needsVideoTranscripts
        ? enrichTweetTranscripts({
            deps,
            contentEnrichment,
            entityId: row.id,
            externalId: row.external_id,
            failOnVideoTranscriptError: payload.waitForEnrichment === true,
            media: currentMedia,
            metadata,
            mentionedProfiles: mentionedTwitterProfilesPromise,
            billingUserId,
            provider: payload.provider,
            processingRequestId: payload.processingRequestId,
          })
        : Promise.resolve({
            videos: currentMedia.filter(
              (entry): entry is TranscriptEligibleTwitterMediaEntry =>
                entry.type === "video" || entry.type === "youtube",
            ),
            updated: false,
          }),
      needsImageDescriptions
        ? analyzeTweetImageDescriptions({
            deps,
            contentEnrichment,
            media: currentMedia,
          })
        : Promise.resolve({
            media: currentMedia,
            updated: false,
          }),
      mentionedTwitterProfilesPromise,
    ]);

  const awaitedMedia = mergeTweetMedia({
    baseMedia: currentMedia,
    imageMedia: imageEnrichment.media,
    transcriptVideos: transcriptEnrichment.videos,
  });
  const awaitedMediaUpdated =
    transcriptEnrichment.updated || imageEnrichment.updated;
  const awaitedUpdated =
    awaitedMediaUpdated || mentionedTwitterProfiles.updated;
  const missingRequiredDescriptions = hasPendingTwitterImageDescriptions(
    awaitedMedia,
    { includeVideoThumbnails: false },
  );
  const missingVideoTranscripts =
    payload.skipMediaTranscription !== true &&
    hasMissingTwitterVideoTranscripts(awaitedMedia);
  const hasDeferredVideoSummaryWork =
    contentEnrichment.hasMissingVideoMediaSummaries(awaitedMedia);
  const awaitedErrors: string[] = [];

  if (missingRequiredDescriptions) {
    awaitedErrors.push(
      "Twitter media description enrichment is still incomplete",
    );
  }
  if (missingVideoTranscripts) {
    awaitedErrors.push(
      "Twitter video transcript enrichment is still incomplete",
    );
  }

  const awaitedMetadata: Partial<TweetContentEntity> = {
    ...metadata,
    media: awaitedMedia,
  };
  const requiredPersistencePromise = Promise.all([
    ensureTwitterProfileSaved({
      deps,
      metadata: awaitedMetadata,
      provider: payload.provider,
    }),
    (async () => {
      if (awaitedMediaUpdated) {
        await deps.storage.pageInteractions.patchContentEntityMetadata({
          contentEntityId: row.id,
          patch: {
            media: awaitedMedia,
          },
        });
      }
    })(),
  ]);

  const linkedArticleSavePromise = saveLinkedTweetArticles({
    deps,
    tweetId: row.id,
    tweet: metadata,
  });
  const requiredPromise = (async (): Promise<EnrichContentOutput> => {
    const [[twitterProfileSavedUpdated], linkedArticles] = await Promise.all([
      requiredPersistencePromise,
      linkedArticleSavePromise,
    ]);
    const articleError = linkedArticles.failed
      ? `Could not index ${linkedArticles.failed} linked ${linkedArticles.failed === 1 ? "article" : "articles"}`
      : undefined;
    const enrichmentErrors = articleError
      ? [...awaitedErrors, articleError]
      : awaitedErrors;

    return buildTweetOutput({
      rowId: row.id,
      externalId: row.external_id,
      metadata: awaitedMetadata,
      updated:
        awaitedUpdated ||
        hasDeferredVideoSummaryWork ||
        twitterProfileSavedUpdated ||
        linkedArticles.updated,
      success: true,
      message:
        enrichmentErrors.length > 0
          ? enrichmentErrors.join("; ")
          : !awaitedUpdated &&
              !needsVideoTranscripts &&
              !needsImageDescriptions &&
              !hasDeferredVideoSummaryWork &&
              !twitterProfileSavedUpdated &&
              !linkedArticles.updated &&
              !mentionedTwitterProfiles.updated
            ? "No-op: tweet already enriched"
            : !awaitedUpdated &&
                !hasDeferredVideoSummaryWork &&
                !twitterProfileSavedUpdated &&
                !linkedArticles.updated &&
                !mentionedTwitterProfiles.updated
              ? "No-op: tweet enrichment unavailable"
              : undefined,
      recoverableError:
        awaitedErrors.length > 0
          ? {
              stage: "twitter-media-enrichment",
              message: enrichmentErrors.join("; "),
            }
          : undefined,
      includeEntity: payload.waitForEnrichment,
    });
  })();

  const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
    const requiredOutput = await requiredPromise;
    const [twitterProfileSavedUpdated] = await requiredPersistencePromise;
    const summaryEnrichment = await contentEnrichment.enrichVideoMediaSummaries(
      {
        contentSummaryWorkflow: deps.contentSummaryWorkflow,
        contentBodies: deps.storage.contentBodies,
        userId: billingUserId ?? deps.userId,
        media: awaitedMedia,
        onError: async (error, context) => {
          contentEnrichment.reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType: "twitter",
            stage: "generate-video-summary",
            userId: billingUserId ?? deps.userId,
            entityId: row.id,
            extras: {
              mediaIndex: context.mediaIndex,
              language: context.language,
            },
          });
          await deps.contentProcessingWorkflow.recordSummaryAiConnectionUnavailable(
            {
              deps,
              requestId: payload.processingRequestId,
              contentEntityId: row.id,
              error,
            },
          );
        },
      },
    );
    const [imageAssetErrors, avatarUploaded] = await Promise.all([
      persistTweetMediaAssets({
        deps,
        contentEnrichment,
        media: summaryEnrichment.media,
        entityId: row.id,
        userId: billingUserId,
      }),
      runBoundaryEffect(
        enrichTweetAuthorAvatar({
          deps,
          contentEnrichment,
          entityId: row.id,
          userId: billingUserId,
          authorHandle: metadata.author_handle,
          provider: payload.provider,
        }),
      ),
    ]);

    const completionErrors = [...awaitedErrors, ...imageAssetErrors];
    if (summaryEnrichment.missingSummaries) {
      completionErrors.push(
        "Twitter video summary enrichment is still incomplete",
      );
    }

    const completionMedia = preserveLatestVideoEnrichment({
      latestMedia: await loadLatestTweetMedia({
        deps,
        entityId: row.id,
      }),
      nextMedia: summaryEnrichment.media,
    });

    if (awaitedMediaUpdated || summaryEnrichment.updated) {
      await deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: row.id,
        patch: {
          media: completionMedia,
        },
      });
    }

    return buildTweetOutput({
      rowId: row.id,
      externalId: row.external_id,
      metadata: {
        ...awaitedMetadata,
        media: completionMedia,
      },
      updated:
        awaitedUpdated ||
        twitterProfileSavedUpdated ||
        (await linkedArticleSavePromise).updated ||
        summaryEnrichment.updated ||
        avatarUploaded ||
        imageAssetErrors.length > 0,
      success: true,
      message:
        completionErrors.length > 0
          ? completionErrors.join("; ")
          : avatarUploaded
            ? undefined
            : requiredOutput.message,
      recoverableError:
        completionErrors.length > 0
          ? {
              stage: "twitter-media-enrichment",
              message: completionErrors.join("; "),
            }
          : undefined,
    });
  })();

  if (!payload.waitForEnrichment) {
    return backgroundPromise;
  }

  return contentEnrichment.createDeferredEnrichContentResult({
    requiredResult: requiredPromise,
    backgroundResult: backgroundPromise,
  });
}

import type { RedditContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeRedditMediaEntries } from "@app/common/features/reddit/utils/media";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from "@app/common/features/entitlements/constants";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type {
  EnrichContentResult,
  RecoverableEnrichContentOutput,
} from "../../core/utils/deferred-enrichment";
import type { RedditContentEnrichmentCollaborators } from "../utils/content-enrichment";
import { preserveLatestVideoEnrichment } from "../../core/utils/preserve-latest-video-enrichment";
import { toRedditMetadata } from "./enrich-reddit-content-helpers";
import {
  analyzeRedditMedia,
  enrichRedditTranscripts,
  hasMissingRedditImageDescriptions,
  hasMissingRedditVideoTranscripts,
} from "../utils/reddit-media-enrichment";
import { persistRedditAssets } from "../utils/reddit-asset-persistence";

type EnrichRedditContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
  skipMediaTranscription?: boolean;
  skipBilling?: boolean;
  processingRequestId?: string;
};

async function ensureSubredditSaved(params: {
  deps: FunctionHandlerDeps;
  metadata: Partial<RedditContentEntity>;
}): Promise<boolean> {
  const subredditName = params.metadata.subreddit_name?.trim();
  if (!subredditName) {
    return false;
  }

  const saveResult =
    await params.deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
      {
        data: {
          type: "subreddit",
          external_id: `subreddit:${subredditName.toLowerCase()}`,
          subreddit_name: subredditName,
          url: `https://www.reddit.com/r/${subredditName}/`,
        },
        skipUserLibrary: true,
        skipBilling: true,
      },
      params.deps,
    );

  return saveResult.isNew;
}

function getSubredditAvatarAssetPath(
  metadata: Partial<RedditContentEntity>,
): string | undefined {
  const subredditId = metadata.subreddit_id?.trim();
  if (!subredditId) {
    return undefined;
  }

  return `avatars/reddit/${subredditId}`;
}

function buildSubredditUnavatarUrl(
  buildUnavatarUrl: FunctionHandlerDeps["socialProfileAssetsWorkflow"]["buildUnavatarUrl"],
  metadata: Partial<RedditContentEntity>,
): string | undefined {
  const subredditName = metadata.subreddit_name?.trim();
  if (!subredditName) {
    return undefined;
  }

  return buildUnavatarUrl({
    network: "reddit",
    handle: subredditName,
  });
}

function removeImageUrlQueryString(
  value: string | undefined,
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }

  const normalizedInput = trimmed.startsWith("//")
    ? `https:${trimmed}`
    : trimmed;
  try {
    const url = new URL(normalizedInput);
    url.search = "";
    return url.toString();
  } catch {
    return normalizedInput.split("?")[0] || undefined;
  }
}

function buildRedditOutput(params: {
  rowId: string;
  metadata: Partial<RedditContentEntity>;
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
            id: params.rowId,
            type: "reddit",
          } as RedditContentEntity,
        }
      : {}),
  };
}

export async function enrichRedditContent(
  payload: EnrichRedditContentInput & { waitForEnrichment: true },
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
): Promise<EnrichContentResult>;
export async function enrichRedditContent(
  payload: EnrichRedditContentInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
): Promise<EnrichContentOutput>;
export async function enrichRedditContent(
  payload: EnrichRedditContentInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
): Promise<EnrichContentResult> {
  const entityId = payload.entity_id?.trim();
  if (!entityId) {
    return {
      success: true,
      updated: false,
      message: "No-op: missing entity_id",
    };
  }

  const row = await deps.storage.reddit.getRedditContentEntity(entityId);

  if (!row || row.type !== "reddit") {
    return {
      success: true,
      updated: false,
      message: "No-op: Reddit entity not found",
    };
  }

  const metadata = toRedditMetadata(row.metadata);
  const media = normalizeRedditMediaEntries(metadata);
  const needsImageDescriptions = hasMissingRedditImageDescriptions(media);
  const needsVideoTranscripts =
    payload.skipMediaTranscription !== true &&
    hasMissingRedditVideoTranscripts(media);
  const needsBillableWork = needsImageDescriptions || needsVideoTranscripts;
  const skipBilling = payload.skipBilling === true;
  const billingUserId =
    !skipBilling && needsBillableWork
      ? await deps.contentBillingWorkflow.resolveBillingUserIdForEntity({
          deps,
          rowUserId: row.user_id,
        })
      : null;

  if (
    billingUserId &&
    needsBillableWork &&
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

  const [imageAnalysis, transcriptEnrichment] = await Promise.all([
    analyzeRedditMedia({
      deps,
      contentEnrichment,
      entityId: row.id,
      media,
      billingUserId,
    }),
    payload.skipMediaTranscription
      ? Promise.resolve({ media, updated: false, errors: [] })
      : enrichRedditTranscripts({
          deps,
          contentEnrichment,
          entityId: row.id,
          media,
          metadata,
          billingUserId,
          processingRequestId: payload.processingRequestId,
        }),
  ]);
  let avatarUploaded = false;

  const awaitedMedia = transcriptEnrichment.media.map((entry, index) => {
    const analyzedEntry = imageAnalysis.media[index] ?? entry;

    if (entry.type !== "video" || analyzedEntry.type !== "video") {
      return {
        ...entry,
        ...analyzedEntry,
      };
    }

    return {
      ...analyzedEntry,
      ...entry,
      ...(analyzedEntry.thumbnail || entry.thumbnail
        ? {
            thumbnail: {
              type: "image" as const,
              ...(entry.thumbnail ?? {}),
              ...(analyzedEntry.thumbnail ?? {}),
            },
          }
        : {}),
    };
  });

  const errors = [...imageAnalysis.errors, ...transcriptEnrichment.errors];
  const missingDescriptions = hasMissingRedditImageDescriptions(awaitedMedia);
  const missingVideoTranscripts =
    payload.skipMediaTranscription !== true &&
    hasMissingRedditVideoTranscripts(awaitedMedia);
  const hasDeferredVideoSummaryWork =
    contentEnrichment.hasMissingVideoMediaSummaries(awaitedMedia);

  if (missingDescriptions) {
    errors.push("Reddit media description enrichment is still incomplete");
  }
  if (missingVideoTranscripts) {
    errors.push("Reddit video transcript enrichment is still incomplete");
  }

  if (errors.length > 0) {
    deps.services.logger.warn("Reddit enrichment completed with media errors", {
      entityId: row.id,
      errors,
    });
  }

  const awaitedUpdated = imageAnalysis.updated || transcriptEnrichment.updated;
  const awaitedMetadata: Partial<RedditContentEntity> = {
    ...metadata,
    media: awaitedMedia,
  };
  const subredditSavePromise = ensureSubredditSaved({
    deps,
    metadata: awaitedMetadata,
  });

  const requiredPromise = (async (): Promise<EnrichContentOutput> => {
    if (awaitedUpdated) {
      await deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: row.id,
        patch: {
          media: awaitedMedia,
        },
      });
    }

    const subredditSavedUpdated = await subredditSavePromise;

    return buildRedditOutput({
      rowId: row.id,
      metadata: awaitedMetadata,
      updated:
        awaitedUpdated || hasDeferredVideoSummaryWork || subredditSavedUpdated,
      success: true,
      message:
        errors.length > 0
          ? errors.join("; ")
          : awaitedUpdated ||
              hasDeferredVideoSummaryWork ||
              subredditSavedUpdated
            ? undefined
            : "No-op: reddit already enriched",
      recoverableError:
        errors.length > 0
          ? {
              stage: "reddit-media-enrichment",
              message: errors.join("; "),
            }
          : undefined,
      includeEntity: payload.waitForEnrichment,
    });
  })();

  const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
    const requiredOutput = await requiredPromise;
    const subredditSavedUpdated = await subredditSavePromise;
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
            contentType: "reddit",
            stage: "generate-video-summary",
            entityId: row.id,
            userId: billingUserId ?? deps.userId,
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
    const assetPersistence = await persistRedditAssets({
      deps,
      contentEnrichment,
      entityId: row.id,
      media: summaryEnrichment.media,
    });
    const assetErrors = assetPersistence.errors;

    const authorHandle = metadata.author_handle?.trim();
    if (authorHandle) {
      const avatarAssetPath =
        deps.socialProfileAssetsWorkflow.getSocialAvatarAssetPath({
          network: "reddit",
          handle: authorHandle,
        });
      const avatarExists =
        await deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
          deps,
          assetPath: avatarAssetPath,
        });

      if (!avatarExists) {
        try {
          await deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
            {
              deps,
              sourceUrls: [
                deps.socialProfileAssetsWorkflow.buildUnavatarUrl({
                  network: "reddit",
                  handle: authorHandle,
                }),
                metadata.author_favicon_url,
              ],
              assetPath: avatarAssetPath,
            },
          );
          avatarUploaded = true;
        } catch (avatarError) {
          deps.services.logger.error("Failed to upload Reddit author avatar", {
            authorHandle,
            error: avatarError,
          });
        }
      }
    }

    const subredditAvatarAssetPath = getSubredditAvatarAssetPath(metadata);
    const subredditAvatarUrl = removeImageUrlQueryString(
      metadata.subreddit_favicon_url,
    );
    const subredditUnavatarUrl = buildSubredditUnavatarUrl(
      deps.socialProfileAssetsWorkflow.buildUnavatarUrl,
      metadata,
    );
    if (
      subredditAvatarAssetPath &&
      (subredditAvatarUrl || subredditUnavatarUrl)
    ) {
      const subredditAvatarExists =
        await deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
          deps,
          assetPath: subredditAvatarAssetPath,
          contentType: "image/webp",
        });

      if (!subredditAvatarExists) {
        try {
          await deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
            {
              deps,
              sourceUrls: [subredditAvatarUrl, subredditUnavatarUrl],
              assetPath: subredditAvatarAssetPath,
              processing: { format: "webp" },
            },
          );
          avatarUploaded = true;
        } catch (avatarError) {
          deps.services.logger.error(
            "Failed to upload Reddit subreddit avatar",
            {
              subredditId: metadata.subreddit_id,
              error: avatarError,
            },
          );
        }
      }
    }

    const completionErrors = [...errors, ...assetErrors];
    if (summaryEnrichment.missingSummaries) {
      completionErrors.push(
        "Reddit video summary enrichment is still incomplete",
      );
    }

    const latestRow = await deps.storage.reddit.getRedditContentEntity(row.id);
    const completionMedia = preserveLatestVideoEnrichment({
      latestMedia: normalizeRedditMediaEntries(
        toRedditMetadata(latestRow?.metadata),
      ),
      nextMedia: assetPersistence.media,
    });
    if (
      awaitedUpdated ||
      summaryEnrichment.updated ||
      assetPersistence.updated
    ) {
      await deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: row.id,
        patch: {
          media: completionMedia,
        },
      });
    }

    return buildRedditOutput({
      rowId: row.id,
      metadata: {
        ...awaitedMetadata,
        media: completionMedia,
      },
      updated:
        awaitedUpdated ||
        subredditSavedUpdated ||
        summaryEnrichment.updated ||
        assetPersistence.updated ||
        avatarUploaded ||
        assetErrors.length > 0,
      success: true,
      message:
        completionErrors.length > 0
          ? completionErrors.join("; ")
          : avatarUploaded && requiredOutput.message?.startsWith("No-op:")
            ? undefined
            : requiredOutput.message,
      recoverableError:
        completionErrors.length > 0
          ? {
              stage: "reddit-media-enrichment",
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

export const enrichRedditContentOptions: FunctionHandlerOptions = {
  requiresAuth: false,
};

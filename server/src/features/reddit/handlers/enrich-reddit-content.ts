import { Effect } from "effect";
import type { RedditContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeRedditMediaEntries } from "@app/common/features/core/utils/social-media/reddit-media";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, databaseStep } from "../../core/utils/attempt";
import {
  runEnrichment,
  type EnrichContentResult,
  type EnrichmentPlan,
  type EnrichmentStopOptions,
  type RecoverableEnrichContentOutput,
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

type RedditMedia = NonNullable<RedditContentEntity["media"]>;

type EnrichRedditContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
  skipMediaTranscription?: boolean;
  skipBilling?: boolean;
  processingRequestId?: string;
};

function ensureSubredditSaved(
  deps: FunctionHandlerDeps,
  metadata: Partial<RedditContentEntity>,
): Effect.Effect<boolean, unknown> {
  const subredditName = metadata.subreddit_name?.trim();
  if (!subredditName) return Effect.succeed(false);
  return attempt(async () =>
    deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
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
      deps,
    ),
  ).pipe(
    Effect.map((result) => result.isNew),
    Effect.uninterruptible,
  );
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
  options?: EnrichmentStopOptions,
): Promise<EnrichContentResult>;
export async function enrichRedditContent(
  payload: EnrichRedditContentInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentOutput>;
export async function enrichRedditContent(
  payload: EnrichRedditContentInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentResult> {
  return runEnrichment(
    prepareRedditEnrichment(payload, deps, contentEnrichment),
    {
      waitForEnrichment: payload.waitForEnrichment,
      ...options,
      createResult: contentEnrichment.createDeferredEnrichContentResult,
    },
  );
}

function prepareRedditEnrichment(
  payload: EnrichRedditContentInput,
  deps: FunctionHandlerDeps,
  contentEnrichment: RedditContentEnrichmentCollaborators,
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
      deps.storage.reddit.getRedditContentEntity(entityId),
    );
    if (!row || row.type !== "reddit") {
      return {
        success: true,
        updated: false,
        message: "No-op: Reddit entity not found",
      };
    }

    const metadata = toRedditMetadata(row.metadata);
    const storedMedia = normalizeRedditMediaEntries(metadata);
    const needsBillableWork =
      hasMissingRedditImageDescriptions(storedMedia) ||
      (payload.skipMediaTranscription !== true &&
        hasMissingRedditVideoTranscripts(storedMedia));
    const billingUserId =
      payload.skipBilling !== true && needsBillableWork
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

    const input = {
      deps,
      contentEnrichment,
      entityId: row.id,
      media: storedMedia,
      billingUserId,
    };
    const [imageAnalysis, transcriptEnrichment] = yield* Effect.all(
      [
        analyzeRedditMedia(input),
        payload.skipMediaTranscription
          ? Effect.succeed({ media: storedMedia, updated: false, errors: [] })
          : enrichRedditTranscripts({
              ...input,
              metadata,
              processingRequestId: payload.processingRequestId,
            }),
      ],
      { concurrency: "unbounded" },
    );

    const media = mergeRedditMedia(
      transcriptEnrichment.media,
      imageAnalysis.media,
    );
    const errors = [...imageAnalysis.errors, ...transcriptEnrichment.errors];
    if (hasMissingRedditImageDescriptions(media)) {
      errors.push("Reddit media description enrichment is still incomplete");
    }
    if (
      payload.skipMediaTranscription !== true &&
      hasMissingRedditVideoTranscripts(media)
    ) {
      errors.push("Reddit video transcript enrichment is still incomplete");
    }
    if (errors.length > 0) {
      deps.services.logger.warn(
        "Reddit enrichment completed with media errors",
        { entityId: row.id, errors },
      );
    }

    const updated = imageAnalysis.updated || transcriptEnrichment.updated;
    const hasMissingSummaries =
      contentEnrichment.hasMissingVideoMediaSummaries(media);
    const enriched = { ...metadata, media };
    let isNewSubreddit = false;

    const required = Effect.gen(function* () {
      [isNewSubreddit] = yield* Effect.all(
        [
          ensureSubredditSaved(deps, enriched),
          updated ? storeRedditMedia(deps, row.id, media) : Effect.void,
        ],
        { concurrency: "unbounded" },
      );
      const hasWork = updated || hasMissingSummaries || isNewSubreddit;
      return buildRedditOutput({
        rowId: row.id,
        metadata: enriched,
        updated: hasWork,
        success: true,
        message: getRedditMessage(errors, hasWork),
        recoverableError: toRecoverableError(errors),
        includeEntity: payload.waitForEnrichment,
      });
    });

    const background = Effect.gen(function* () {
      const summaries = yield* summarizeRedditVideos({
        ...input,
        media,
        processingRequestId: payload.processingRequestId,
      });
      // Stores the paid summaries before the asset uploads, which can fail.
      if (summaries.updated) {
        yield* storeLatestRedditMedia(deps, row.id, summaries.media);
      }
      const assets = yield* persistRedditAssets({
        deps,
        contentEnrichment,
        entityId: row.id,
        media: summaries.media,
      });
      const hasNewAvatar = yield* storeRedditAvatars(deps, metadata);
      if (updated || assets.updated) {
        yield* storeLatestRedditMedia(deps, row.id, assets.media);
      }

      const completionErrors = [...errors, ...assets.errors];
      if (summaries.missingSummaries) {
        completionErrors.push(
          "Reddit video summary enrichment is still incomplete",
        );
      }
      return buildRedditOutput({
        rowId: row.id,
        metadata: enriched,
        updated:
          updated ||
          isNewSubreddit ||
          summaries.updated ||
          assets.updated ||
          hasNewAvatar ||
          assets.errors.length > 0,
        success: true,
        message: getRedditMessage(
          completionErrors,
          updated || hasMissingSummaries || isNewSubreddit || hasNewAvatar,
        ),
        recoverableError: toRecoverableError(completionErrors),
      });
    });

    return { required, background: () => background };
  });
}

function getRedditMessage(
  errors: string[],
  hasWork: boolean,
): string | undefined {
  if (errors.length > 0) return errors.join("; ");
  return hasWork ? undefined : "No-op: reddit already enriched";
}

function toRecoverableError(
  errors: string[],
): RecoverableEnrichContentOutput["recoverableError"] {
  return errors.length > 0
    ? { stage: "reddit-media-enrichment", message: errors.join("; ") }
    : undefined;
}

function mergeRedditMedia(
  transcriptMedia: RedditMedia,
  analyzedMedia: RedditMedia,
): RedditMedia {
  return transcriptMedia.map((entry, index) => {
    const analyzed = analyzedMedia[index] ?? entry;
    if (entry.type !== "video" || analyzed.type !== "video") {
      return { ...entry, ...analyzed } as RedditMedia[number];
    }
    return {
      ...analyzed,
      ...entry,
      ...(analyzed.thumbnail || entry.thumbnail
        ? {
            thumbnail: {
              type: "image" as const,
              ...(entry.thumbnail ?? {}),
              ...(analyzed.thumbnail ?? {}),
            },
          }
        : {}),
    };
  });
}

function storeRedditMedia(
  deps: FunctionHandlerDeps,
  contentEntityId: string,
  media: RedditMedia,
): Effect.Effect<void, unknown> {
  return databaseStep(async () =>
    deps.storage.pageInteractions.patchContentEntityMetadata({
      contentEntityId,
      patch: { media },
    }),
  ).pipe(Effect.asVoid);
}

/** Keeps a transcript or summary that another run stored in the meantime. */
function storeLatestRedditMedia(
  deps: FunctionHandlerDeps,
  contentEntityId: string,
  media: RedditMedia,
): Effect.Effect<void, unknown> {
  return databaseStep(async () =>
    deps.storage.reddit.getRedditContentEntity(contentEntityId),
  ).pipe(
    Effect.flatMap((latestRow) =>
      storeRedditMedia(
        deps,
        contentEntityId,
        preserveLatestVideoEnrichment({
          latestMedia: normalizeRedditMediaEntries(
            toRedditMetadata(latestRow?.metadata),
          ),
          nextMedia: media,
        }),
      ),
    ),
  );
}

function summarizeRedditVideos({
  deps,
  contentEnrichment,
  entityId,
  media,
  billingUserId,
  processingRequestId,
}: {
  deps: FunctionHandlerDeps;
  contentEnrichment: RedditContentEnrichmentCollaborators;
  entityId: string;
  media: RedditMedia;
  billingUserId?: string | null;
  processingRequestId?: string;
}) {
  const userId = billingUserId ?? deps.userId;
  return attempt(async (signal) =>
    contentEnrichment.enrichVideoMediaSummaries({
      signal,
      contentSummaryWorkflow: deps.contentSummaryWorkflow,
      contentBodies: deps.storage.contentBodies,
      userId,
      media,
      onError: async (error, context) => {
        contentEnrichment.reportAsyncEnrichmentIssue({
          backendSentry: deps.services.backendSentry,
          error,
          contentType: "reddit",
          stage: "generate-video-summary",
          entityId,
          userId,
          extras: {
            mediaIndex: context.mediaIndex,
            language: context.language,
          },
        });
        await deps.contentProcessingWorkflow.recordSummaryAiConnectionUnavailable(
          {
            deps,
            requestId: processingRequestId,
            contentEntityId: entityId,
            error,
          },
        );
      },
    }),
  );
}

/** Stores the avatars of the author and the subreddit. Gives true for a new one. */
function storeRedditAvatars(
  deps: FunctionHandlerDeps,
  metadata: Partial<RedditContentEntity>,
): Effect.Effect<boolean> {
  const profileAssets = deps.socialProfileAssetsWorkflow;
  return Effect.gen(function* () {
    let hasNewAvatar = false;
    const authorHandle = metadata.author_handle?.trim();
    if (authorHandle) {
      hasNewAvatar = yield* storeAvatar({
        deps,
        assetPath: profileAssets.getSocialAvatarAssetPath({
          network: "reddit",
          handle: authorHandle,
        }),
        getSourceUrls: () => [
          profileAssets.buildUnavatarUrl({
            network: "reddit",
            handle: authorHandle,
          }),
          metadata.author_favicon_url,
        ],
        logFailure: (error) =>
          deps.services.logger.error("Failed to upload Reddit author avatar", {
            authorHandle,
            error,
          }),
      });
    }

    const subredditPath = getSubredditAvatarAssetPath(metadata);
    const subredditUrls = [
      removeImageUrlQueryString(metadata.subreddit_favicon_url),
      buildSubredditUnavatarUrl(profileAssets.buildUnavatarUrl, metadata),
    ];
    if (subredditPath && subredditUrls.some(Boolean)) {
      const isNew = yield* storeAvatar({
        deps,
        assetPath: subredditPath,
        getSourceUrls: () => subredditUrls,
        format: "webp",
        logFailure: (error) =>
          deps.services.logger.error(
            "Failed to upload Reddit subreddit avatar",
            { subredditId: metadata.subreddit_id, error },
          ),
      });
      hasNewAvatar ||= isNew;
    }
    return hasNewAvatar;
  });
}

function storeAvatar({
  deps,
  assetPath,
  getSourceUrls,
  format,
  logFailure,
}: {
  deps: FunctionHandlerDeps;
  assetPath: string;
  getSourceUrls: () => Array<string | undefined>;
  format?: "webp";
  logFailure: (error: unknown) => void;
}): Effect.Effect<boolean> {
  const profileAssets = deps.socialProfileAssetsWorkflow;
  return Effect.gen(function* () {
    const isStored = yield* attempt(async () =>
      profileAssets.hasStoredImageAssetPath({
        deps,
        assetPath,
        ...(format ? { contentType: `image/${format}` } : {}),
      }),
    );
    if (isStored) return false;
    yield* attempt(async () =>
      profileAssets.uploadRemoteProfileImageAssetFromSources({
        deps,
        sourceUrls: getSourceUrls(),
        assetPath,
        ...(format ? { processing: { format } } : {}),
      }),
    );
    return true;
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logFailure(error);
        return false;
      }),
    ),
  );
}

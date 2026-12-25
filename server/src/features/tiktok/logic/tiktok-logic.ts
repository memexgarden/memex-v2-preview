import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  TiktokContentEntity,
  ImageMediaEntry,
} from "@app/common/features/page-interactions/types";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import {
  extractPrimaryTiktokVideoEntry,
  normalizeTiktokMediaEntries,
} from "@app/common/features/core/utils/social-media/tiktok-media";
import { mediaEntryHasTranscript } from "@app/common/features/content-bodies/types";
import {
  getTiktokAvatarAssetPath,
  getTiktokMediaAssetPath,
} from "../utils/asset-paths";
import type {
  EnrichTiktokContentInput,
  GetTiktokVideoCoreDataOptions,
  TiktokEnrichmentWorkflow,
} from "../types";
import { normalizeSocialAccountHandle } from "@app/common/features/social-media/utils/profile-assets";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import { attempt, databaseStep } from "../../core/utils/attempt";
import {
  runEnrichment,
  type EnrichContentResult,
  type EnrichmentPlan,
  type EnrichmentStopOptions,
  type RecoverableEnrichContentOutput,
} from "../../core/utils/deferred-enrichment";

import { analyzeTiktokMedia } from "../utils/analyze-tiktok-media";

type TiktokEnrichmentDeps = Pick<
  FunctionHandlerDeps,
  | "storage"
  | "services"
  | "imageAnalysisWorkflow"
  | "videoSummaryWorkflow"
  | "contentSummaryWorkflow"
  | "contentBillingWorkflow"
  | "contentProcessingWorkflow"
  | "socialProfileAssetsWorkflow"
>;

function toTiktokMetadata(metadata: unknown): Partial<TiktokContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<TiktokContentEntity>;
}

function needsTiktokCoreData(metadata: Partial<TiktokContentEntity>): boolean {
  const primaryVideo = extractPrimaryTiktokVideoEntry(metadata);
  const author = metadata.author;

  return (
    !(metadata.description?.trim().length ?? 0) ||
    !primaryVideo?.original_url?.trim().length ||
    !primaryVideo?.audio_url?.trim().length ||
    !primaryVideo?.thumbnail?.original_url?.trim().length ||
    !author?.id?.trim().length ||
    !author?.key?.trim().length ||
    !author?.nickname?.trim().length ||
    !author?.avatarMedium?.trim().length ||
    !author?.uniqueId?.trim().length
  );
}

function needsTiktokTranscript(
  metadata: Partial<TiktokContentEntity>,
): boolean {
  const primaryVideo = extractPrimaryTiktokVideoEntry(metadata);

  return (
    !!(
      primaryVideo?.audio_url?.trim().length ||
      primaryVideo?.original_url?.trim().length
    ) && !mediaEntryHasTranscript(primaryVideo)
  );
}

function buildTiktokOutput(params: {
  rowId: string;
  externalId: string | null;
  metadata: Partial<TiktokContentEntity>;
  updated: boolean;
  success?: boolean;
  message?: string;
  includeEntity?: boolean;
  recoverableError?: RecoverableEnrichContentOutput["recoverableError"];
}): RecoverableEnrichContentOutput {
  return {
    success: params.success ?? true,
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
            type: "tiktok",
          } as TiktokContentEntity,
        }
      : {}),
  };
}

/** Gives the errors of the images that it could not store. */
function persistTiktokImages(params: {
  deps: TiktokEnrichmentDeps;
  userId: string | null;
  media: TiktokContentEntity["media"];
}): Effect.Effect<string[]> {
  const { deps } = params;
  const images = params.media.flatMap(
    (entry): ImageMediaEntry[] | ImageMediaEntry =>
      entry.type === "image" ? entry : (entry.thumbnail ?? []),
  );
  return Effect.forEach(
    images,
    (image): Effect.Effect<string[]> => {
      const { asset_id: assetId, original_url: sourceUrl } = image;
      if (!assetId?.trim() || !sourceUrl?.trim()) return Effect.succeed([]);
      const assetPath = getTiktokMediaAssetPath(assetId);
      return Effect.gen(function* () {
        const isStored = yield* attempt(async () =>
          deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
            deps,
            assetPath,
          }),
        );
        if (isStored) return [];
        const { bytes, contentType } = yield* attempt(async () =>
          deps.services.tiktok.fetchRemoteAsset(sourceUrl),
        );
        yield* Effect.uninterruptible(
          attempt(async () =>
            deps.storage.tiktok.uploadImageAsset({
              assetPath,
              bytes,
              contentType,
            }),
          ),
        );
        return [];
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "tiktok",
              stage: "upload-image",
              userId: params.userId,
              extras: { assetId },
            });
            return [
              `Failed to upload TikTok image asset ${assetId}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            ];
          }),
        ),
      );
    },
    { concurrency: "unbounded" },
  ).pipe(Effect.map((errors) => errors.flat()));
}

function persistTiktokAvatar(params: {
  deps: TiktokEnrichmentDeps;
  handle: string;
  assetPath: string;
  avatarUrl: string | undefined;
}): Effect.Effect<boolean> {
  const { assetPath, deps } = params;
  const profileAssets = deps.socialProfileAssetsWorkflow;
  return Effect.gen(function* () {
    const isStored = yield* attempt(async () =>
      profileAssets.hasStoredImageAssetPath({ deps, assetPath }),
    );
    if (isStored) return false;
    yield* attempt(async () =>
      profileAssets.uploadRemoteProfileImageAssetFromSources({
        deps,
        sourceUrls: [
          profileAssets.buildUnavatarUrl({
            network: "tiktok",
            handle: params.handle,
          }),
          params.avatarUrl,
        ],
        assetPath,
      }),
    );
    return true;
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        deps.services.logger.error("Failed to upload TikTok avatar image", {
          error,
        });
        return false;
      }),
    ),
  );
}

function describeErrors(errors: string[]) {
  const message = errors.length > 0 ? errors.join("; ") : undefined;
  return {
    message,
    recoverableError: message
      ? { stage: "tiktok-media-enrichment", message }
      : undefined,
  };
}

type TiktokLogicDeps = TiktokEnrichmentDeps & {
  fetchVideoCoreData: (
    videoId: string,
    options?: GetTiktokVideoCoreDataOptions,
  ) => Promise<TiktokContentEntity>;
  selfHosted: boolean;
};

export class TiktokLogic
  extends Logic<TiktokLogicDeps, Record<string, never>>
  implements TiktokEnrichmentWorkflow
{
  constructor(deps: TiktokLogicDeps) {
    super({ deps, initialState: {} });
  }

  /** `TiktokEnrichmentWorkflow` gives a Promise to its callers. */
  enrichTiktokContent(
    payload: EnrichTiktokContentInput,
    userId: string | null,
    options?: EnrichmentStopOptions,
  ): Promise<EnrichContentResult> {
    return runEnrichment(this.prepareEnrichment(payload, userId), {
      waitForEnrichment: payload.waitForEnrichment,
      ...options,
    });
  }

  private storeMetadata(
    contentEntityId: string,
    patch: Partial<TiktokContentEntity>,
  ): Effect.Effect<void, unknown> {
    return databaseStep(async () =>
      this.deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId,
        patch,
      }),
    ).pipe(Effect.asVoid);
  }

  private prepareEnrichment(
    payload: EnrichTiktokContentInput,
    userId: string | null,
  ): Effect.Effect<EnrichContentOutput | EnrichmentPlan, unknown> {
    const { deps } = this;
    return Effect.gen({ self: this }, function* () {
      const entityId = payload.entity_id?.trim();
      if (!entityId) {
        return {
          success: true,
          updated: false,
          message: "No-op: missing entity_id",
        };
      }

      const row = yield* attempt(async () =>
        deps.storage.tiktok.getContentEntity(entityId),
      );
      if (!row || row.type !== "tiktok") {
        return {
          success: true,
          updated: false,
          message: "No-op: TikTok entity not found",
        };
      }

      const metadata = toTiktokMetadata(row.metadata);
      const currentMedia = normalizeTiktokMediaEntries(metadata);
      const savedVideo = currentMedia.find((entry) => entry.type === "video");
      const savedDuration =
        savedVideo?.duration ?? (savedVideo?.duration_ms ?? 0) / 1000;
      const coreData = yield* this.readCoreData({
        row,
        metadata,
        currentMedia,
        userId,
        isFree:
          payload.skipBilling === true ||
          (savedDuration > 0 && !deps.selfHosted),
      });

      const refreshedMedia = normalizeTiktokMediaEntries(coreData);
      // The transcript fetch rebuilds the video from its playback URLs.
      // Keep the source duration for subsequent saves of this shared item.
      const refreshedVideo = refreshedMedia.find(
        (entry) => entry.type === "video",
      );
      if (refreshedVideo && savedDuration > 0) {
        refreshedVideo.duration = savedDuration;
      }
      const analysis = yield* analyzeTiktokMedia({
        deps,
        userId,
        media: refreshedMedia,
        entityId: row.id,
      });
      const { media } = analysis;
      const mediaUpdated =
        analysis.updated ||
        JSON.stringify(currentMedia) !== JSON.stringify(media);
      const descriptionUpdated =
        (metadata.description ?? "") !== (coreData.description ?? "");
      const author = resolveAuthor(metadata.author, coreData.author);
      const patch: Partial<TiktokContentEntity> = {
        media,
        ...(descriptionUpdated ? { description: coreData.description } : {}),
        ...(author.updated && author.next ? { author: author.next } : {}),
      };
      const nextMetadata = { ...metadata, ...patch };
      const hasMissingSummaries =
        deps.videoSummaryWorkflow.hasMissingVideoMediaSummaries(media);
      const metadataUpdated =
        mediaUpdated || author.updated || descriptionUpdated;

      if (
        !metadataUpdated &&
        !hasMissingSummaries &&
        analysis.errors.length === 0
      ) {
        return buildTiktokOutput({
          rowId: row.id,
          externalId: row.external_id,
          metadata: nextMetadata,
          updated: false,
          message: needsTiktokCoreData(metadata)
            ? "No-op: TikTok enrichment unavailable"
            : "No-op: TikTok already enriched",
          includeEntity: payload.waitForEnrichment,
        });
      }

      return {
        required: this.storeMetadata(row.id, patch).pipe(
          Effect.as(
            buildTiktokOutput({
              rowId: row.id,
              externalId: row.external_id,
              metadata: nextMetadata,
              updated: metadataUpdated || hasMissingSummaries,
              ...describeErrors(analysis.errors),
              includeEntity: payload.waitForEnrichment,
            }),
          ),
        ),
        background: () =>
          Effect.gen({ self: this }, function* () {
            const summaries = yield* this.summarizeVideos({
              entityId: row.id,
              media,
              userId,
              processingRequestId: payload.processingRequestId,
            });
            // Stores the paid summaries before the asset uploads.
            if (summaries.updated) {
              yield* this.storeMetadata(row.id, { media: summaries.media });
            }
            const imageErrors = yield* persistTiktokImages({
              deps,
              userId,
              media: summaries.media,
            });
            const avatarUploaded =
              author.handle && author.avatarPath
                ? yield* persistTiktokAvatar({
                    deps,
                    handle: author.handle,
                    assetPath: author.avatarPath,
                    avatarUrl: author.next?.avatarMedium,
                  })
                : false;

            return buildTiktokOutput({
              rowId: row.id,
              externalId: row.external_id,
              metadata: { ...nextMetadata, media: summaries.media },
              updated:
                metadataUpdated ||
                summaries.updated ||
                avatarUploaded ||
                imageErrors.length > 0,
              ...describeErrors([
                ...analysis.errors,
                ...imageErrors,
                ...(summaries.missingSummaries
                  ? ["TikTok video summary enrichment is still incomplete"]
                  : []),
              ]),
            });
          }),
      };
    });
  }

  private readCoreData(params: {
    row: { external_id: string | null; user_id?: string | null };
    metadata: Partial<TiktokContentEntity>;
    currentMedia: TiktokContentEntity["media"];
    userId: string | null;
    isFree: boolean;
  }): Effect.Effect<Partial<TiktokContentEntity>, unknown> {
    const { deps } = this;
    const { metadata, row, userId } = params;
    const videoId = row.external_id;
    const shouldFetchCoreData = needsTiktokCoreData(metadata);
    if (!videoId || !(shouldFetchCoreData || needsTiktokTranscript(metadata))) {
      return Effect.succeed({ ...metadata, media: params.currentMedia });
    }
    return Effect.gen(function* () {
      const billingUserId = params.isFree
        ? null
        : yield* attempt(async () =>
            deps.contentBillingWorkflow.resolveBillingUserIdForEntity({
              deps: { userId },
              rowUserId: row.user_id,
            }),
          );
      return yield* attempt(async (signal) =>
        deps.fetchVideoCoreData(videoId, {
          signal,
          existingEntity: metadata,
          fetchTranscript: true,
          billingUserId,
        }),
      );
    });
  }

  private summarizeVideos(params: {
    entityId: string;
    media: TiktokContentEntity["media"];
    userId: string | null;
    processingRequestId?: string;
  }) {
    const { deps } = this;
    const { entityId, media, userId } = params;
    return attempt(async (signal) =>
      deps.videoSummaryWorkflow.enrichVideoMediaSummaries({
        signal,
        contentSummaryWorkflow: deps.contentSummaryWorkflow,
        contentBodies: deps.storage.contentBodies,
        userId,
        media,
        onError: async (error, context) => {
          reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType: "tiktok",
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
              requestId: params.processingRequestId,
              contentEntityId: entityId,
              error,
            },
          );
        },
      }),
    );
  }
}

type TiktokAuthor = TiktokContentEntity["author"];

/** The stored author with the fresh data and the path of the stored avatar. */
function resolveAuthor(
  saved: TiktokAuthor | undefined,
  fetched: TiktokAuthor | undefined,
) {
  const changed =
    JSON.stringify(saved ?? null) !== JSON.stringify(fetched ?? null);
  const author = changed ? fetched : saved;
  const handle =
    normalizeSocialAccountHandle(author?.uniqueId) ??
    normalizeSocialAccountHandle(author?.key) ??
    normalizeSocialAccountHandle(author?.id);
  const avatarPath =
    handle != null ? getTiktokAvatarAssetPath(handle) : undefined;
  const needsAvatarPath =
    author != null && avatarPath != null && author.avatarImg !== avatarPath;
  return {
    next: needsAvatarPath ? { ...author, avatarImg: avatarPath } : author,
    updated: changed || needsAvatarPath,
    handle,
    avatarPath,
  };
}

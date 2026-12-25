import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FacebookContentEntity } from "@app/common/features/page-interactions/types";
import { isTranscriptBodyRef } from "@app/common/features/content-bodies/types";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, databaseStep } from "../../core/utils/attempt";
import { type EnrichmentPlan } from "../../core/utils/deferred-enrichment";
import type { RecoverableEnrichContentOutput } from "../../content-enrichment/types";
import {
  getFacebookAvatarAssetPath,
  getFacebookTranscriptSourceUrl,
} from "../utils/facebook-assets";
import {
  getFacebookPostData,
  resolveFacebookSourceUrl,
} from "../handlers/get-facebook-post-data";
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import { normalizeSocialAccountHandle } from "@app/common/features/social-media/utils/profile-assets";
import type { FacebookContentEnrichmentCollaborators } from "../utils/content-enrichment";
import {
  analyzeFacebookMedia,
  persistFacebookMediaAssets,
} from "../utils/facebook-image-enrichment";
import {
  enrichFacebookTranscript,
  mergeFacebookMedia,
} from "../utils/facebook-transcript-enrichment";
import type { FacebookContentRow } from "../storage/types";

export type EnrichFacebookContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
  skipMediaTranscription?: boolean;
  skipBilling?: boolean;
  processingRequestId?: string;
};

function toFacebookMetadata(metadata: unknown): Partial<FacebookContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<FacebookContentEntity>;
}

function buildFacebookOutput(params: {
  rowId: string;
  metadata: Partial<FacebookContentEntity>;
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
            type: "facebook",
          } as FacebookContentEntity,
        }
      : {}),
  };
}

/** A new post can be read a moment before its row is visible. */
function readStoredPost(
  deps: FunctionHandlerDeps,
  entityId: string,
): Effect.Effect<FacebookContentRow | null, unknown> {
  return Effect.gen(function* () {
    for (const delay of [200, 400, null]) {
      const row = yield* attempt(async () =>
        deps.storage.facebook.getContentEntity(entityId),
      );
      if (row) return row;
      if (delay) yield* Effect.sleep(delay);
    }
    return null;
  });
}

type FacebookLogicDeps = {
  handler: FunctionHandlerDeps;
  contentEnrichment: FacebookContentEnrichmentCollaborators;
};

export class FacebookLogic extends Logic<
  FacebookLogicDeps,
  Record<string, never>
> {
  constructor(deps: FacebookLogicDeps) {
    super({ deps, initialState: {} });
  }

  enrichFacebookContent(
    payload: EnrichFacebookContentInput,
  ): Effect.Effect<EnrichContentOutput | EnrichmentPlan, unknown> {
    const { handler: deps, contentEnrichment } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const entityId = payload.entity_id?.trim();
      if (!entityId) {
        return {
          success: true,
          updated: false,
          message: "No-op: missing entity_id",
        };
      }

      const row = yield* readStoredPost(deps, entityId);
      if (!row || row.type !== "facebook") {
        return {
          success: false,
          updated: false,
          message: "Facebook entity not found after retry",
        };
      }

      const metadata = toFacebookMetadata(row.metadata);
      const storedMedia = Array.isArray(metadata.media) ? metadata.media : [];
      const hydration =
        storedMedia.length > 0
          ? { media: storedMedia, errors: [] }
          : yield* this.readMissingMedia(row.id, metadata);
      const currentMedia = hydration.media;

      const billingUserId =
        payload.skipBilling !== true && currentMedia.length > 0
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

      const [imageAnalysis, transcriptEnrichment] = yield* Effect.all(
        [
          analyzeFacebookMedia({
            deps,
            contentEnrichment,
            entityId,
            media: currentMedia,
            billingUserId,
          }),
          payload.skipMediaTranscription
            ? Effect.succeed({
                media: currentMedia,
                updated: false,
                errors: [],
              })
            : enrichFacebookTranscript({
                deps,
                contentEnrichment,
                entityId,
                media: currentMedia,
                metadata,
                billingUserId,
                processingRequestId: payload.processingRequestId,
              }),
        ],
        { concurrency: "unbounded" },
      );

      const media = mergeFacebookMedia({
        baseMedia: currentMedia,
        analyzedMedia: imageAnalysis.media,
        transcriptMedia: transcriptEnrichment.media,
      });
      const errors = [
        ...hydration.errors,
        ...imageAnalysis.errors,
        ...transcriptEnrichment.errors,
        ...getIncompleteMediaErrors(media, payload),
      ];
      const updated =
        storedMedia.length < currentMedia.length ||
        imageAnalysis.updated ||
        transcriptEnrichment.updated;
      const hasWork =
        updated || contentEnrichment.hasMissingVideoMediaSummaries(media);
      const requiredOutput = buildFacebookOutput({
        rowId: row.id,
        metadata: { ...metadata, media },
        updated: hasWork,
        success: true,
        message:
          errors.length > 0
            ? errors.join("; ")
            : hasWork
              ? undefined
              : "No-op: facebook media already enriched",
        recoverableError: toRecoverableError(errors),
        includeEntity: payload.waitForEnrichment,
      });

      return {
        required: updated
          ? this.storeMedia(row.id, media).pipe(Effect.as(requiredOutput))
          : Effect.succeed(requiredOutput),
        background: ({ message }) =>
          this.finishInBackground({
            payload,
            rowId: row.id,
            metadata,
            media,
            updated,
            errors,
            requiredMessage: message,
            userId: billingUserId ?? deps.userId,
          }),
      };
    });
  }

  /** Reads the post again when it was stored without its media. */
  private readMissingMedia(
    rowId: string,
    metadata: Partial<FacebookContentEntity>,
  ): Effect.Effect<{
    media: FacebookContentEntity["media"];
    errors: string[];
  }> {
    const { handler: deps, contentEnrichment } = this.deps;
    return attempt(async () =>
      getFacebookPostData({
        deps,
        sourceUrl: resolveFacebookSourceUrl({
          ...metadata,
          id: rowId,
          type: "facebook",
        }),
      }),
    ).pipe(
      Effect.map(({ media }) => ({ media, errors: [] })),
      Effect.catch((error) =>
        Effect.sync(() => {
          contentEnrichment.reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType: "facebook",
            stage: "hydrate-media",
            entityId: rowId,
            userId: deps.userId,
          });
          return {
            media: [],
            errors: [
              `Failed to hydrate missing Facebook media from source: ${
                error instanceof Error ? error.message : String(error)
              }`,
            ],
          };
        }),
      ),
    );
  }

  private storeMedia(
    contentEntityId: string,
    media: FacebookContentEntity["media"],
  ): Effect.Effect<void, unknown> {
    const { pageInteractions } = this.deps.handler.storage;
    return databaseStep(async () =>
      pageInteractions.patchContentEntityMetadata({
        contentEntityId,
        patch: { media },
      }),
    ).pipe(Effect.asVoid);
  }

  private finishInBackground(post: {
    payload: EnrichFacebookContentInput;
    rowId: string;
    metadata: Partial<FacebookContentEntity>;
    media: FacebookContentEntity["media"];
    updated: boolean;
    errors: string[];
    requiredMessage?: string;
    userId: string | null | undefined;
  }): Effect.Effect<EnrichContentOutput, unknown> {
    const { handler: deps, contentEnrichment } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const summaries = yield* attempt(async (signal) =>
        contentEnrichment.enrichVideoMediaSummaries({
          signal,
          contentSummaryWorkflow: deps.contentSummaryWorkflow,
          contentBodies: deps.storage.contentBodies,
          userId: post.userId,
          media: post.media,
          onError: async (error, context) => {
            contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "facebook",
              stage: "generate-video-summary",
              entityId: post.rowId,
              userId: post.userId,
              extras: {
                mediaIndex: context.mediaIndex,
                language: context.language,
              },
            });
            await deps.contentProcessingWorkflow.recordSummaryAiConnectionUnavailable(
              {
                deps,
                requestId: post.payload.processingRequestId,
                contentEntityId: post.rowId,
                error,
              },
            );
          },
        }),
      );
      if (post.updated || summaries.updated) {
        yield* this.storeMedia(post.rowId, summaries.media);
      }

      const [assetFailures, avatar] = yield* Effect.all(
        [
          persistFacebookMediaAssets({ deps, media: summaries.media }),
          this.storeAvatar(post),
        ],
        { concurrency: "unbounded" },
      );
      const errors = [...post.errors];
      for (const { assetId, error } of assetFailures) {
        contentEnrichment.reportAsyncEnrichmentIssue({
          backendSentry: deps.services.backendSentry,
          error,
          contentType: "facebook",
          stage: "upload-image",
          userId: deps.userId,
          extras: { assetId },
        });
        errors.push(
          `Failed to upload Facebook image asset ${assetId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      if (avatar.error) errors.push(avatar.error);
      if (summaries.missingSummaries) {
        errors.push("Facebook video summary enrichment is still incomplete");
      }

      return buildFacebookOutput({
        rowId: post.rowId,
        metadata: { ...post.metadata, media: summaries.media },
        updated:
          post.updated ||
          summaries.updated ||
          avatar.uploaded ||
          assetFailures.length > 0,
        success: true,
        message:
          errors.length > 0
            ? errors.join("; ")
            : avatar.uploaded && post.requiredMessage?.startsWith("No-op:")
              ? undefined
              : post.requiredMessage,
        recoverableError: toRecoverableError(errors),
      });
    });
  }

  private storeAvatar(post: {
    rowId: string;
    metadata: Partial<FacebookContentEntity>;
    userId: string | null | undefined;
  }): Effect.Effect<{ uploaded: boolean; error?: string }> {
    const { handler: deps, contentEnrichment } = this.deps;
    const profileAssets = deps.socialProfileAssetsWorkflow;
    const sourceUrl = post.metadata.author_profile_picture_url?.trim();
    const handle = normalizeSocialAccountHandle(post.metadata.author_handle);
    const authorId = post.metadata.author_id;
    if ((!handle && !sourceUrl) || !authorId) {
      return Effect.succeed({ uploaded: false });
    }

    const assetPath = getFacebookAvatarAssetPath(authorId);
    return Effect.gen(function* () {
      const isStored = yield* attempt(async () =>
        profileAssets.hasStoredImageAssetPath({ deps, assetPath }),
      );
      if (isStored) return { uploaded: false };
      yield* attempt(async () =>
        profileAssets.uploadRemoteProfileImageAssetFromSources({
          deps,
          sourceUrls: [
            handle
              ? profileAssets.buildUnavatarUrl({ network: "facebook", handle })
              : undefined,
            sourceUrl,
          ],
          assetPath,
        }),
      );
      return { uploaded: true };
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          contentEnrichment.reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType: "facebook",
            stage: "upload-avatar",
            entityId: post.rowId,
            userId: post.userId,
          });
          return {
            uploaded: false,
            error: "Failed to upload Facebook author avatar",
          };
        }),
      ),
    );
  }
}

function toRecoverableError(
  errors: string[],
): RecoverableEnrichContentOutput["recoverableError"] {
  return errors.length > 0
    ? { stage: "facebook-media-enrichment", message: errors.join("; ") }
    : undefined;
}

function getIncompleteMediaErrors(
  media: FacebookContentEntity["media"],
  payload: EnrichFacebookContentInput,
): string[] {
  const errors: string[] = [];
  const isDescribed = (image: { description?: string }) =>
    !!image.description?.trim();
  if (
    media.some((item) =>
      item.type === "image"
        ? !isDescribed(item)
        : item.type === "video" &&
          !!item.thumbnail &&
          !isDescribed(item.thumbnail),
    )
  ) {
    errors.push("Facebook media description enrichment is still incomplete");
  }
  if (
    payload.skipMediaTranscription !== true &&
    media.some(
      (item) =>
        item.type === "video" &&
        !!getFacebookTranscriptSourceUrl(item) &&
        Object.keys(item.transcript ?? {}).length === 0 &&
        !isTranscriptBodyRef(item.transcript_ref),
    )
  ) {
    errors.push("Facebook video transcript enrichment is still incomplete");
  }
  return errors;
}

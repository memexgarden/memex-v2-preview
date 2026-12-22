import { Logic } from "@app/common/features/core/logic/logic";
import type { FacebookContentEntity } from "@app/common/features/page-interactions/types";
import { isTranscriptBodyRef } from "@app/common/features/content-bodies/utils";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  getFacebookAvatarAssetPath,
  getFacebookTranscriptSourceUrl,
} from "../utils/facebook-assets";
import {
  getFacebookPostData,
  resolveFacebookSourceUrl,
} from "../handlers/fetch-facebook-post";
import { CLIENT_ACTION_MIN_START_USAGE_MICROS } from "@app/common/features/entitlements/constants";
import type {
  EnrichContentResult,
  RecoverableEnrichContentOutput,
} from "../../content-enrichment/types";
import { normalizeSocialAccountHandle } from "@app/common/features/social/utils/profile-assets";
import type { FacebookContentRow } from "../storage/facebook-storage";
import type { FacebookContentEnrichmentCollaborators } from "../utils/content-enrichment";
import {
  analyzeFacebookMedia,
  persistFacebookMediaAssets,
} from "../utils/facebook-image-enrichment";
import {
  enrichFacebookTranscript,
  mergeFacebookMedia,
} from "../utils/facebook-transcript-enrichment";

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

async function getFacebookContentRowWithRetry(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  attempts?: number;
}): Promise<FacebookContentRow | null> {
  const attempts = Math.max(1, params.attempts ?? 3);

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const row = await params.deps.storage.facebook.getContentEntity(
      params.entityId,
    );
    if (row) {
      return row;
    }
    if (attempt < attempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
    }
  }

  return null;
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

  async enrichFacebookContent(
    payload: EnrichFacebookContentInput,
  ): Promise<EnrichContentResult> {
    const { handler: deps, contentEnrichment } = this.deps;
    const entityId = payload.entity_id?.trim();
    if (!entityId) {
      return {
        success: true,
        updated: false,
        message: "No-op: missing entity_id",
      };
    }

    const row = await getFacebookContentRowWithRetry({
      deps,
      entityId,
    });
    if (!row || row.type !== "facebook") {
      return {
        success: false,
        updated: false,
        message: "Facebook entity not found after retry",
      };
    }

    const metadata = toFacebookMetadata(row.metadata);
    let currentMedia = Array.isArray(metadata.media) ? metadata.media : [];
    let mediaHydratedFromSource = false;
    const mediaHydrationErrors: string[] = [];
    const skipBilling = payload.skipBilling === true;

    if (currentMedia.length === 0) {
      try {
        const sourceUrl = resolveFacebookSourceUrl({
          ...metadata,
          id: row.id,
          type: "facebook",
        });
        const refreshedEntity = await getFacebookPostData({
          deps,
          sourceUrl,
        });
        if (refreshedEntity.media.length > 0) {
          currentMedia = refreshedEntity.media;
          mediaHydratedFromSource = true;
        }
      } catch (error) {
        mediaHydrationErrors.push(
          `Failed to hydrate missing Facebook media from source: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        contentEnrichment.reportAsyncEnrichmentIssue({
          backendSentry: deps.services.backendSentry,
          error,
          contentType: "facebook",
          stage: "hydrate-media",
          entityId: row.id,
          userId: deps.userId,
        });
      }
    }

    const billingUserId =
      !skipBilling && currentMedia.length > 0
        ? await deps.contentBillingWorkflow.resolveBillingUserIdForEntity({
            deps,
            rowUserId: row.user_id,
          })
        : null;

    if (
      billingUserId &&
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
      analyzeFacebookMedia({
        deps,
        contentEnrichment,
        entityId,
        media: currentMedia as FacebookContentEntity["media"],
        billingUserId,
      }),
      payload.skipMediaTranscription
        ? Promise.resolve({
            media: currentMedia as FacebookContentEntity["media"],
            updated: false,
            errors: [],
          })
        : enrichFacebookTranscript({
            deps,
            contentEnrichment,
            entityId,
            media: currentMedia as FacebookContentEntity["media"],
            metadata,
            billingUserId,
            processingRequestId: payload.processingRequestId,
          }),
    ]);

    const awaitedMedia = mergeFacebookMedia({
      baseMedia: currentMedia as FacebookContentEntity["media"],
      analyzedMedia: imageAnalysis.media,
      transcriptMedia: transcriptEnrichment.media,
    });

    const missingDescriptions = awaitedMedia.some(
      (item) =>
        (item.type === "image" && !(item.description?.trim().length ?? 0)) ||
        (item.type === "video" &&
          !!item.thumbnail &&
          !(item.thumbnail.description?.trim().length ?? 0)),
    );
    const missingVideoTranscript = awaitedMedia.some(
      (item) =>
        payload.skipMediaTranscription !== true &&
        item.type === "video" &&
        !!getFacebookTranscriptSourceUrl(item) &&
        Object.keys(item.transcript ?? {}).length === 0 &&
        !isTranscriptBodyRef(item.transcript_ref),
    );
    const hasDeferredVideoSummaryWork =
      contentEnrichment.hasMissingVideoMediaSummaries(awaitedMedia);
    const awaitedErrors = [
      ...mediaHydrationErrors,
      ...imageAnalysis.errors,
      ...transcriptEnrichment.errors,
    ];

    if (missingDescriptions) {
      awaitedErrors.push(
        "Facebook media description enrichment is still incomplete",
      );
    }
    if (missingVideoTranscript) {
      awaitedErrors.push(
        "Facebook video transcript enrichment is still incomplete",
      );
    }

    const awaitedUpdated =
      mediaHydratedFromSource ||
      imageAnalysis.updated ||
      transcriptEnrichment.updated;
    const awaitedMetadata: Partial<FacebookContentEntity> = {
      ...metadata,
      media: awaitedMedia,
    };
    const requiredOutput = buildFacebookOutput({
      rowId: row.id,
      metadata: awaitedMetadata,
      updated: awaitedUpdated || hasDeferredVideoSummaryWork,
      success: true,
      message:
        awaitedErrors.length > 0
          ? awaitedErrors.join("; ")
          : awaitedUpdated || hasDeferredVideoSummaryWork
            ? undefined
            : "No-op: facebook media already enriched",
      recoverableError:
        awaitedErrors.length > 0
          ? {
              stage: "facebook-media-enrichment",
              message: awaitedErrors.join("; "),
            }
          : undefined,
      includeEntity: payload.waitForEnrichment,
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

      return requiredOutput;
    })();

    const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
      await requiredPromise;
      const summaryEnrichment =
        await contentEnrichment.enrichVideoMediaSummaries({
          contentSummaryWorkflow: deps.contentSummaryWorkflow,
          contentBodies: deps.storage.contentBodies,
          userId: billingUserId ?? deps.userId,
          media: awaitedMedia,
          onError: async (error, context) => {
            contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "facebook",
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
        });
      const completionMedia = summaryEnrichment.media;
      const avatarSourceUrl = metadata.author_profile_picture_url?.trim();
      const avatarAssetPath = metadata.author_id
        ? getFacebookAvatarAssetPath(metadata.author_id)
        : undefined;
      const authorHandle = normalizeSocialAccountHandle(metadata.author_handle);

      const [mediaAssetErrors, avatar] = await Promise.all([
        persistFacebookMediaAssets({
          deps,
          contentEnrichment,
          media: completionMedia,
        }),
        (async () => {
          if ((!authorHandle && !avatarSourceUrl) || !avatarAssetPath) {
            return { uploaded: false };
          }

          const avatarExists =
            await deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
              deps,
              assetPath: avatarAssetPath,
            });

          if (avatarExists) {
            return { uploaded: false };
          }

          try {
            await deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
              {
                deps,
                sourceUrls: [
                  authorHandle
                    ? deps.socialProfileAssetsWorkflow.buildUnavatarUrl({
                        network: "facebook",
                        handle: authorHandle,
                      })
                    : undefined,
                  avatarSourceUrl,
                ],
                assetPath: avatarAssetPath,
              },
            );
            return { uploaded: true };
          } catch (error) {
            contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "facebook",
              stage: "upload-avatar",
              entityId: row.id,
              userId: billingUserId ?? deps.userId,
            });
            return {
              uploaded: false,
              error: "Failed to upload Facebook author avatar",
            };
          }
        })(),
      ]);

      const completionErrors = [...awaitedErrors, ...mediaAssetErrors];
      if (avatar.error) completionErrors.push(avatar.error);
      if (summaryEnrichment.missingSummaries) {
        completionErrors.push(
          "Facebook video summary enrichment is still incomplete",
        );
      }

      if (awaitedUpdated || summaryEnrichment.updated) {
        await deps.storage.pageInteractions.patchContentEntityMetadata({
          contentEntityId: row.id,
          patch: {
            media: completionMedia,
          },
        });
      }

      return buildFacebookOutput({
        rowId: row.id,
        metadata: {
          ...awaitedMetadata,
          media: completionMedia,
        },
        updated:
          awaitedUpdated ||
          summaryEnrichment.updated ||
          avatar.uploaded ||
          mediaAssetErrors.length > 0,
        success: true,
        message:
          completionErrors.length > 0
            ? completionErrors.join("; ")
            : avatar.uploaded && requiredOutput.message?.startsWith("No-op:")
              ? undefined
              : requiredOutput.message,
        recoverableError:
          completionErrors.length > 0
            ? {
                stage: "facebook-media-enrichment",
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
}

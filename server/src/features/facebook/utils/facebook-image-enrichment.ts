import type {
  FacebookContentEntity,
  ImageMediaEntry,
} from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  getFacebookMediaAssetPath,
  uploadRemoteAsset,
} from "./facebook-assets";
import type { FacebookContentEnrichmentCollaborators } from "./content-enrichment";

export async function analyzeFacebookMedia(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: FacebookContentEnrichmentCollaborators;
  entityId: string;
  media: FacebookContentEntity["media"];
  billingUserId?: string | null;
}): Promise<{
  media: FacebookContentEntity["media"];
  updated: boolean;
  errors: string[];
}> {
  if (!params.deps.services.openRouter) {
    return {
      media: params.media,
      updated: false,
      errors: [],
    };
  }

  let updated = false;
  const errors: string[] = [];

  const media = await Promise.all(
    params.media.map(async (item) => {
      if (item.type === "image") {
        if (item.description?.trim().length || !item.original_url?.trim()) {
          return item;
        }

        try {
          const description =
            await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
              {
                sourceUrl: item.original_url,
              },
            );
          if (!description) {
            return item;
          }

          updated = true;
          return {
            ...item,
            description,
          };
        } catch (error) {
          errors.push(
            `Failed to analyze Facebook image asset ${item.asset_id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          params.deps.services.logger.error(
            "Failed to analyze Facebook media asset",
            { error },
          );
          params.contentEnrichment.reportAsyncEnrichmentIssue({
            backendSentry: params.deps.services.backendSentry,
            error,
            contentType: "facebook",
            stage: "analyze-image",
            entityId: params.entityId,
            userId: params.billingUserId ?? params.deps.userId,
            extras: {
              assetId: item.asset_id,
            },
          });
          return item;
        }
      }

      if (
        item.type !== "video" ||
        !item.thumbnail ||
        item.thumbnail.description?.trim().length ||
        !item.thumbnail.original_url?.trim()
      ) {
        return item;
      }

      try {
        const description =
          await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
            {
              sourceUrl: item.thumbnail.original_url,
            },
          );
        if (!description) {
          return item;
        }

        updated = true;
        return {
          ...item,
          thumbnail: {
            ...item.thumbnail,
            description,
          },
        };
      } catch (error) {
        errors.push(
          `Failed to analyze Facebook image asset ${item.thumbnail.asset_id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        params.deps.services.logger.error(
          "Failed to analyze Facebook media asset",
          { error },
        );
        params.contentEnrichment.reportAsyncEnrichmentIssue({
          backendSentry: params.deps.services.backendSentry,
          error,
          contentType: "facebook",
          stage: "analyze-image",
          entityId: params.entityId,
          userId: params.billingUserId ?? params.deps.userId,
          extras: {
            assetId: item.thumbnail.asset_id,
          },
        });
        return item;
      }
    }),
  );

  return { media, updated, errors };
}

export async function persistFacebookMediaAssets(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: FacebookContentEnrichmentCollaborators;
  media: FacebookContentEntity["media"];
}): Promise<string[]> {
  const errors: string[] = [];

  await Promise.all(
    params.media.map(async (item) => {
      const images: ImageMediaEntry[] =
        item.type === "image"
          ? [item]
          : item.type === "video" && item.thumbnail
            ? [item.thumbnail]
            : [];

      await Promise.all(
        images.map(async (image) => {
          if (!image.asset_id?.trim() || !image.original_url?.trim()) {
            return;
          }

          const assetPath = getFacebookMediaAssetPath(image.asset_id);
          const assetExists =
            await params.deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath(
              {
                deps: params.deps,
                assetPath,
              },
            );

          if (!assetExists) {
            try {
              await uploadRemoteAsset({
                deps: params.deps,
                sourceUrl: image.original_url,
                assetPath,
              });
            } catch (error) {
              errors.push(
                `Failed to upload Facebook image asset ${image.asset_id}: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
              params.contentEnrichment.reportAsyncEnrichmentIssue({
                backendSentry: params.deps.services.backendSentry,
                error,
                contentType: "facebook",
                stage: "upload-image",
                userId: params.deps.userId,
                extras: {
                  assetId: image.asset_id,
                },
              });
            }
          }
        }),
      );
    }),
  );

  return errors;
}

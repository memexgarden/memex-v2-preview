import { mapRedditMediaAssetIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type {
  ImageMediaEntry,
  RedditContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  getRedditMediaAssetPath,
  getRedditVideoAssetPath,
  hasStoredRedditAsset,
} from "./media-assets";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { RedditContentEnrichmentCollaborators } from "./content-enrichment";

export async function persistRedditAssets(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: RedditContentEnrichmentCollaborators;
  media: NonNullable<RedditContentEntity["media"]>;
  entityId: string;
}): Promise<{
  media: NonNullable<RedditContentEntity["media"]>;
  updated: boolean;
  errors: string[];
}> {
  const errors: string[] = [];
  let updated = false;

  const persistImageAsset = async (args: {
    image: ImageMediaEntry;
    type: "image" | "video-thumbnail";
    index: number;
  }): Promise<{ image: ImageMediaEntry; updated: boolean }> => {
    if (!args.image.original_url?.trim()) {
      return { image: args.image, updated: false };
    }

    const existingAssetId = args.image.asset_id?.trim();
    const assetId =
      existingAssetId ??
      (await mapRedditMediaAssetIdDeterministic({
        contentEntityId: params.entityId,
        type: args.type,
        index: args.index,
      }));

    const assetPath = getRedditMediaAssetPath(assetId);
    const assetExists = await hasStoredRedditAsset({
      deps: params.deps,
      assetPath,
    });

    if (!assetExists) {
      try {
        await params.deps.redditMediaWorkflow.uploadRedditImageAsset({
          media: {
            ...args.image,
            asset_id: assetId,
          },
        });
      } catch (error) {
        errors.push(
          `Failed to upload Reddit image asset ${assetId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        params.contentEnrichment.reportAsyncEnrichmentIssue({
          backendSentry: params.deps.services.backendSentry,
          error,
          contentType: "reddit",
          stage: "upload-image",
          userId: params.deps.userId,
          extras: {
            assetId,
          },
        });
        return { image: args.image, updated: false };
      }
    }

    if (existingAssetId) {
      return { image: args.image, updated: false };
    }

    return {
      image: {
        ...args.image,
        asset_id: assetId,
      },
      updated: true,
    };
  };

  const media = await Promise.all(
    params.media.map(async (item, index) => {
      let nextItem = item;

      if (nextItem.type === "video" && nextItem.original_url?.trim()) {
        const existingAssetId = nextItem.asset_id?.trim();
        const assetId =
          existingAssetId ??
          (await mapRedditMediaAssetIdDeterministic({
            contentEntityId: params.entityId,
            type: "video",
            index,
          }));
        const videoAssetPath = getRedditVideoAssetPath(assetId);
        const videoAssetExists = await hasStoredRedditAsset({
          deps: params.deps,
          assetPath: videoAssetPath,
        });

        if (!videoAssetExists) {
          try {
            await params.deps.redditMediaWorkflow.uploadRedditVideoAsset({
              assetId,
              sourceUrl: nextItem.original_url,
            });
          } catch (error) {
            errors.push(
              `Failed to upload Reddit video asset ${assetId}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
            params.contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: params.deps.services.backendSentry,
              error,
              contentType: "reddit",
              stage: "upload-video",
              userId: params.deps.userId,
              extras: {
                assetId,
              },
            });
            return nextItem;
          }
        }

        if (!existingAssetId) {
          nextItem = {
            ...nextItem,
            asset_id: assetId,
          };
          updated = true;
        }
      }

      if (nextItem.type === "image") {
        const result = await persistImageAsset({
          image: nextItem,
          type: "image",
          index,
        });
        if (result.updated) {
          updated = true;
        }
        return result.image;
      }

      if (nextItem.thumbnail) {
        const result = await persistImageAsset({
          image: nextItem.thumbnail,
          type: "video-thumbnail",
          index,
        });
        if (result.updated) {
          nextItem = {
            ...nextItem,
            thumbnail: result.image,
          };
          updated = true;
        }
      }

      return nextItem;
    }),
  );

  return { media, updated, errors };
}

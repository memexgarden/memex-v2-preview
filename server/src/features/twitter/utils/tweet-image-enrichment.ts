import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  ImageMediaEntry,
  TweetContentEntity,
} from "@app/common/features/page-interactions/types";
import type { TwitterContentEnrichmentCollaborators } from "./content-enrichment";

export function hasPendingTwitterImageDescriptions(
  media: TweetContentEntity["media"],
  options?: { includeVideoThumbnails?: boolean },
): boolean {
  return media.some((entry) => {
    if (entry.type === "image") {
      return (
        !!entry.asset_id?.trim() &&
        !!entry.original_url?.trim() &&
        !(entry.description?.trim().length ?? 0)
      );
    }

    if (entry.type !== "video" || options?.includeVideoThumbnails === false) {
      return false;
    }

    return (
      !!entry.thumbnail?.asset_id?.trim() &&
      !!entry.thumbnail.original_url?.trim() &&
      !(entry.thumbnail.description?.trim().length ?? 0)
    );
  });
}

export async function analyzeTweetImageDescriptions(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  media: TweetContentEntity["media"];
}): Promise<{
  media: TweetContentEntity["media"];
  updated: boolean;
}> {
  if (!params.deps.services.openRouter) {
    return {
      media: params.media,
      updated: false,
    };
  }

  let updated = false;

  const enrichImageEntry = async (entry: ImageMediaEntry) => {
    if (entry.description?.trim().length || !entry.original_url?.trim()) {
      return entry;
    }

    try {
      const description =
        await params.contentEnrichment.analyzeRemoteImageForIndexing({
          sourceUrl: entry.original_url,
        });

      if (!description) {
        return entry;
      }

      updated = true;
      return {
        ...entry,
        description,
      };
    } catch (error) {
      params.deps.services.logger.error(
        "Failed to enrich Twitter image asset",
        { assetId: entry.asset_id, error },
      );
      params.contentEnrichment.reportAsyncEnrichmentIssue({
        backendSentry: params.deps.services.backendSentry,
        error,
        contentType: "twitter",
        stage: "analyze-image",
        userId: params.deps.userId,
        extras: {
          assetId: entry.asset_id,
        },
      });
      return entry;
    }
  };

  const media = await Promise.all(
    params.media.map(async (entry) => {
      if (entry.type === "image") {
        return enrichImageEntry(entry);
      }

      if (entry.type !== "video" || !entry.thumbnail) {
        return entry;
      }

      return {
        ...entry,
        thumbnail: await enrichImageEntry(entry.thumbnail),
      };
    }),
  );

  return { media, updated };
}

export async function persistTweetMediaAssets(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  media: TweetContentEntity["media"];
  entityId: string;
  userId?: string | null;
}): Promise<string[]> {
  const errors: string[] = [];

  await Promise.all(
    params.media.map(async (entry) => {
      const images: ImageMediaEntry[] =
        entry.type === "image"
          ? [entry]
          : entry.type === "video" && entry.thumbnail
            ? [entry.thumbnail]
            : [];

      await Promise.all(
        images.map(async (image) => {
          if (!image.asset_id?.trim() || !image.original_url?.trim()) {
            return;
          }

          try {
            const assetExists =
              await params.deps.twitterWorkflow.hasTwitterImageAsset({
                assetId: image.asset_id,
              });

            if (!assetExists) {
              await params.deps.twitterWorkflow.uploadTwitterImageAsset({
                media: image,
              });
            }
          } catch (error) {
            errors.push(
              `Failed to cache Twitter image asset ${image.asset_id}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
            params.deps.services.logger.error(
              "Failed to cache Twitter image asset",
              { assetId: image.asset_id, error },
            );
            params.contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: params.deps.services.backendSentry,
              error,
              contentType: "twitter",
              stage: "cache-image",
              userId: params.userId ?? params.deps.userId,
              entityId: params.entityId,
              extras: {
                assetId: image.asset_id,
              },
            });
          }
        }),
      );
    }),
  );

  return errors;
}

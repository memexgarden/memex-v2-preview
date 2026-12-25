import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  ImageMediaEntry,
  TweetContentEntity,
} from "@app/common/features/page-interactions/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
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

type TweetMedia = TweetContentEntity["media"];

export function analyzeTweetImageDescriptions(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  media: TweetMedia;
}): Effect.Effect<{ media: TweetMedia; updated: boolean }> {
  const { deps, contentEnrichment } = params;
  return Effect.gen(function* () {
    if (!deps.services.openRouter) {
      return { media: params.media, updated: false };
    }

    let updated = false;
    const describe = (
      image: ImageMediaEntry,
    ): Effect.Effect<ImageMediaEntry> => {
      const sourceUrl = image.original_url;
      if (image.description?.trim().length || !sourceUrl?.trim()) {
        return Effect.succeed(image);
      }
      return attempt(async (signal) =>
        contentEnrichment.analyzeRemoteImageForIndexing(
          { sourceUrl },
          { signal },
        ),
      ).pipe(
        Effect.map((description) => {
          if (!description) return image;
          updated = true;
          return { ...image, description };
        }),
        // One image that fails does not lose the paid result of another.
        Effect.catch((error) =>
          Effect.sync(() => {
            deps.services.logger.error("Failed to enrich Twitter image asset", {
              assetId: image.asset_id,
              error,
            });
            contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "twitter",
              stage: "analyze-image",
              userId: deps.userId,
              extras: { assetId: image.asset_id },
            });
            return image;
          }),
        ),
      );
    };

    const media = yield* Effect.forEach(
      params.media,
      (entry): Effect.Effect<TweetMedia[number]> => {
        if (entry.type === "image") return describe(entry);
        if (entry.type !== "video" || !entry.thumbnail) {
          return Effect.succeed(entry);
        }
        return Effect.map(describe(entry.thumbnail), (thumbnail) => ({
          ...entry,
          thumbnail,
        }));
      },
      { concurrency: "unbounded" },
    );
    return { media, updated };
  });
}

/** Gives the errors of the images that it could not store. */
export function persistTweetMediaAssets(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  media: TweetMedia;
  entityId: string;
  userId?: string | null;
}): Effect.Effect<string[]> {
  const { deps } = params;
  const images = params.media.flatMap((entry): ImageMediaEntry[] =>
    entry.type === "image"
      ? [entry]
      : entry.type === "video" && entry.thumbnail
        ? [entry.thumbnail]
        : [],
  );
  const store = (image: ImageMediaEntry): Effect.Effect<string[]> => {
    const { asset_id: assetId } = image;
    if (!assetId?.trim() || !image.original_url?.trim()) {
      return Effect.succeed([]);
    }
    return attempt(async () =>
      deps.twitterWorkflow.hasTwitterImageAsset({ assetId }),
    ).pipe(
      Effect.flatMap((isStored) =>
        isStored
          ? Effect.void
          : attemptWrite(async () =>
              deps.twitterWorkflow.uploadTwitterImageAsset({ media: image }),
            ),
      ),
      Effect.as([]),
      Effect.catch((error) =>
        Effect.sync(() => {
          deps.services.logger.error("Failed to cache Twitter image asset", {
            assetId,
            error,
          });
          params.contentEnrichment.reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType: "twitter",
            stage: "cache-image",
            userId: params.userId ?? deps.userId,
            entityId: params.entityId,
            extras: { assetId },
          });
          return [
            `Failed to cache Twitter image asset ${assetId}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          ];
        }),
      ),
    );
  };
  return Effect.map(
    Effect.forEach(images, store, { concurrency: "unbounded" }),
    (errors) => errors.flat(),
  );
}

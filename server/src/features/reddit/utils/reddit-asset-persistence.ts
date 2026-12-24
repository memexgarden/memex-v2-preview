import { Effect } from "effect";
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
import { attempt } from "../../core/utils/attempt";
import type { RedditContentEnrichmentCollaborators } from "./content-enrichment";

type RedditMedia = NonNullable<RedditContentEntity["media"]>;

export function persistRedditAssets(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: RedditContentEnrichmentCollaborators;
  media: RedditMedia;
  entityId: string;
}): Effect.Effect<
  { media: RedditMedia; updated: boolean; errors: string[] },
  unknown
> {
  const { deps, contentEnrichment } = params;
  return Effect.gen(function* () {
    const errors: string[] = [];
    let updated = false;

    /** Gives the ID of the stored asset, or null when it could not be stored. */
    const store = (asset: {
      existingId: string | undefined;
      type: "image" | "video-thumbnail" | "video";
      index: number;
      getPath: (assetId: string) => string;
      upload: (assetId: string) => Promise<unknown>;
    }): Effect.Effect<string | null, unknown> =>
      Effect.gen(function* () {
        const kind = asset.type === "video" ? "video" : "image";
        const assetId =
          asset.existingId ??
          (yield* attempt(async () =>
            mapRedditMediaAssetIdDeterministic({
              contentEntityId: params.entityId,
              type: asset.type,
              index: asset.index,
            }),
          ));
        return yield* Effect.gen(function* () {
          const isStored = yield* attempt(async () =>
            hasStoredRedditAsset({ deps, assetPath: asset.getPath(assetId) }),
          );
          if (!isStored) yield* attempt(async () => asset.upload(assetId));
          if (!asset.existingId) updated = true;
          return assetId;
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              errors.push(
                `Failed to upload Reddit ${kind} asset ${assetId}: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
              contentEnrichment.reportAsyncEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error,
                contentType: "reddit",
                stage: `upload-${kind}`,
                userId: deps.userId,
                extras: { assetId },
              });
              return null;
            }),
          ),
        );
      });

    const storeImage = (
      image: ImageMediaEntry,
      type: "image" | "video-thumbnail",
      index: number,
    ): Effect.Effect<ImageMediaEntry, unknown> =>
      image.original_url?.trim()
        ? store({
            existingId: image.asset_id?.trim(),
            type,
            index,
            getPath: getRedditMediaAssetPath,
            upload: (assetId) =>
              deps.redditMediaWorkflow.uploadRedditImageAsset({
                media: { ...image, asset_id: assetId },
              }),
          }).pipe(
            Effect.map((assetId) =>
              assetId ? { ...image, asset_id: assetId } : image,
            ),
          )
        : Effect.succeed(image);

    const media = yield* Effect.forEach(
      params.media,
      (item, index) =>
        Effect.gen(function* () {
          if (item.type === "image") {
            return yield* storeImage(item, "image", index);
          }
          let video = item;
          const sourceUrl = item.original_url;
          if (sourceUrl?.trim()) {
            const assetId = yield* store({
              existingId: item.asset_id?.trim(),
              type: "video",
              index,
              getPath: getRedditVideoAssetPath,
              upload: (id) =>
                deps.redditMediaWorkflow.uploadRedditVideoAsset({
                  assetId: id,
                  sourceUrl,
                }),
            });
            if (!assetId) return item;
            video = { ...item, asset_id: assetId };
          }
          if (!video.thumbnail) return video;
          return {
            ...video,
            thumbnail: yield* storeImage(
              video.thumbnail,
              "video-thumbnail",
              index,
            ),
          };
        }),
      { concurrency: "unbounded" },
    );
    return { media, updated, errors };
  });
}

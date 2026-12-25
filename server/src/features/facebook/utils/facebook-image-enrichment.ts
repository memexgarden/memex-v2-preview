import { Effect } from "effect";
import type {
  FacebookContentEntity,
  ImageMediaEntry,
} from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import {
  getFacebookMediaAssetPath,
  uploadRemoteAsset,
} from "./facebook-assets";
import type { FacebookContentEnrichmentCollaborators } from "./content-enrichment";

type FacebookMedia = FacebookContentEntity["media"];

export function analyzeFacebookMedia(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: FacebookContentEnrichmentCollaborators;
  entityId: string;
  media: FacebookMedia;
  billingUserId?: string | null;
}): Effect.Effect<{
  media: FacebookMedia;
  updated: boolean;
  errors: string[];
}> {
  const { deps, contentEnrichment } = params;
  return Effect.gen(function* () {
    if (!deps.services.openRouter) {
      return { media: params.media, updated: false, errors: [] };
    }

    let updated = false;
    const errors: string[] = [];
    const describe = (
      image: ImageMediaEntry,
    ): Effect.Effect<string | undefined> => {
      const sourceUrl = image.original_url;
      if (image.description?.trim().length || !sourceUrl?.trim()) {
        return Effect.succeed(undefined);
      }
      return attempt(async (signal) =>
        deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
          { sourceUrl },
          { signal },
        ),
      ).pipe(
        Effect.map((description) => {
          if (description) updated = true;
          return description || undefined;
        }),
        // One image that fails does not lose the paid result of another.
        Effect.catch((error) =>
          Effect.sync(() => {
            errors.push(
              `Failed to analyze Facebook image asset ${image.asset_id}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
            deps.services.logger.error(
              "Failed to analyze Facebook media asset",
              { error },
            );
            contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "facebook",
              stage: "analyze-image",
              entityId: params.entityId,
              userId: params.billingUserId ?? deps.userId,
              extras: { assetId: image.asset_id },
            });
            return undefined;
          }),
        ),
      );
    };

    const media = yield* Effect.forEach(
      params.media,
      (item): Effect.Effect<FacebookMedia[number]> => {
        if (item.type === "image") {
          return Effect.map(describe(item), (description) =>
            description ? { ...item, description } : item,
          );
        }
        const { thumbnail } = item;
        if (item.type !== "video" || !thumbnail) return Effect.succeed(item);
        return Effect.map(describe(thumbnail), (description) =>
          description
            ? { ...item, thumbnail: { ...thumbnail, description } }
            : item,
        );
      },
      { concurrency: "unbounded" },
    );
    return { media, updated, errors };
  });
}

type FacebookAssetFailure = { assetId: string; error: unknown };

/** Gives the images that it could not store. */
export function persistFacebookMediaAssets(params: {
  deps: FunctionHandlerDeps;
  media: FacebookMedia;
}): Effect.Effect<FacebookAssetFailure[]> {
  const { deps } = params;
  const images = params.media.flatMap((item): ImageMediaEntry[] =>
    item.type === "image"
      ? [item]
      : item.type === "video" && item.thumbnail
        ? [item.thumbnail]
        : [],
  );
  const store = (
    image: ImageMediaEntry,
  ): Effect.Effect<FacebookAssetFailure[]> => {
    const { asset_id: assetId, original_url: sourceUrl } = image;
    if (!assetId?.trim() || !sourceUrl?.trim()) return Effect.succeed([]);
    const assetPath = getFacebookMediaAssetPath(assetId);
    return attempt(async () =>
      deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
        deps,
        assetPath,
      }),
    ).pipe(
      Effect.flatMap((isStored) =>
        isStored
          ? Effect.void
          : uploadRemoteAsset({ deps, sourceUrl, assetPath }),
      ),
      Effect.as([]),
      Effect.catch((error) => Effect.succeed([{ assetId, error }])),
    );
  };
  return Effect.map(
    Effect.forEach(images, store, { concurrency: "unbounded" }),
    (failures) => failures.flat(),
  );
}

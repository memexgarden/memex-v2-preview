import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import { getInstagramMediaAssetPath } from "../handlers/fetch-instagram-assets";
import type {
  InstagramMediaPersistenceInput,
  InstagramServiceInterface,
} from "../types";
import type { InstagramStorageInterface } from "../storage/types";

type InstagramAssetsLogicDeps = {
  services: Pick<FunctionHandlerDeps["services"], "backendSentry"> & {
    instagram: InstagramServiceInterface;
  };
  hasStoredImageAssetPath: (assetPath: string) => Promise<boolean>;
  storage: { instagram: InstagramStorageInterface };
};

export class InstagramAssetsLogic extends Logic<
  InstagramAssetsLogicDeps,
  Record<string, never>
> {
  constructor(deps: InstagramAssetsLogicDeps) {
    super({ deps, initialState: {} });
  }

  /** Gives the errors of the images that it could not store. */
  persistInstagramImages(
    params: InstagramMediaPersistenceInput,
  ): Effect.Effect<string[]> {
    const images = params.media.flatMap((entry) => {
      if (entry.type === "video") return entry.thumbnail ?? [];
      return entry.type === "image" || entry.type === "avatar" ? entry : [];
    });
    return Effect.forEach(
      images,
      (image): Effect.Effect<string[]> => {
        const { asset_id: assetId, original_url: sourceUrl } = image;
        if (!assetId?.trim() || !sourceUrl?.trim()) return Effect.succeed([]);
        const assetPath =
          params.contentType === "instagramProfile"
            ? assetId
            : getInstagramMediaAssetPath(assetId);
        return this.storeImage(sourceUrl, assetPath).pipe(
          Effect.as([]),
          Effect.catch((error) =>
            Effect.sync(() => {
              reportAsyncEnrichmentIssue({
                backendSentry: this.deps.services.backendSentry,
                error,
                contentType: params.contentType,
                stage: "upload-image",
                entityId: params.entityId,
                userId: params.callerId,
                extras: { assetId },
              });
              return [
                `Failed to upload Instagram image ${assetId}: ${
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

  private storeImage(
    sourceUrl: string,
    assetPath: string,
  ): Effect.Effect<void, unknown> {
    const { hasStoredImageAssetPath, services, storage } = this.deps;
    return Effect.gen(function* () {
      if (yield* attempt(() => hasStoredImageAssetPath(assetPath))) return;
      const { bytes, contentType } = yield* attempt(async () =>
        services.instagram.fetchRemoteAsset(sourceUrl),
      );
      yield* Effect.uninterruptible(
        attempt(async () =>
          storage.instagram.uploadImageAsset({
            assetPath,
            bytes,
            contentType,
          }),
        ),
      );
    });
  }
}

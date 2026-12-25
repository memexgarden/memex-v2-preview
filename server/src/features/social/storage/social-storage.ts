import { Effect } from "effect";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";

import type {
  SocialImageAssetTransform,
  SocialStorageInterface,
} from "../types";

function getStoragePath(assetPath: string): string {
  return `images/${assetPath}`;
}

export class SocialStorage implements SocialStorageInterface {
  constructor(
    private readonly deps: { objectStorage: ObjectStorageServiceInterface },
  ) {}

  hasImageAsset(params: {
    assetPath: string;
    contentType?: string;
  }): Effect.Effect<boolean, unknown> {
    return attempt((signal) =>
      this.deps.objectStorage.download({
        bucket: "images",
        path: getStoragePath(params.assetPath),
        signal,
      }),
    ).pipe(
      Effect.map(({ data, error }) => {
        if (error || !data) return false;
        if (!params.contentType) return true;
        return (
          data.type.split(";")[0]?.trim().toLowerCase() === params.contentType
        );
      }),
    );
  }

  uploadImageAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Effect.Effect<void, unknown> {
    return attemptWrite(() =>
      this.deps.objectStorage.upload({
        bucket: "images",
        path: getStoragePath(params.assetPath),
        body: params.bytes,
        contentType: params.contentType,
        upsert: true,
      }),
    ).pipe(
      Effect.flatMap(({ error }) => (error ? Effect.fail(error) : Effect.void)),
    );
  }

  downloadTransformedImageAsset(params: {
    assetPath: string;
    transform: SocialImageAssetTransform;
  }): Effect.Effect<Uint8Array, unknown> {
    return attempt(async (signal) => {
      const { data, error } = await this.deps.objectStorage.download({
        bucket: "images",
        path: getStoragePath(params.assetPath),
        transform: params.transform,
        signal,
      });
      if (error || !data) {
        throw error ?? new Error("Failed to process image asset");
      }
      return new Uint8Array(await data.arrayBuffer());
    });
  }
}

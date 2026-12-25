import type { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  SocialRemoteImageAsset,
  SocialServiceInterface,
  SocialStorageInterface,
  SocialImageAssetProcessing,
} from "../types";
import {
  uploadRemoteImageAsset,
  uploadRemoteImageAssetFromSources,
} from "../utils/remote-image-assets";

type SocialLogicDeps = {
  service: SocialServiceInterface;
  storage: SocialStorageInterface;
};

export class SocialLogic extends Logic<SocialLogicDeps, Record<string, never>> {
  constructor(deps: SocialLogicDeps) {
    super({ deps, initialState: {} });
  }

  hasStoredImageAssetPath(params: {
    assetPath: string;
    contentType?: string;
  }): Effect.Effect<boolean, unknown> {
    return this.deps.storage.hasImageAsset(params);
  }

  uploadRemoteProfileImageAsset(params: {
    sourceUrl: string;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  }): Effect.Effect<SocialRemoteImageAsset, unknown> {
    return uploadRemoteImageAsset(this.deps, params);
  }

  uploadRemoteProfileImageAssetFromSources(params: {
    sourceUrls: Array<string | undefined>;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  }): Effect.Effect<SocialRemoteImageAsset & { sourceUrl: string }, unknown> {
    return uploadRemoteImageAssetFromSources(this.deps, params);
  }
}

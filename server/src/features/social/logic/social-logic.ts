import { Logic } from "@app/common/features/core/logic/logic";
import type {
  SocialRemoteImageAsset,
  SocialServiceInterface,
  SocialStorageInterface,
} from "../types";
import {
  uploadRemoteImageAsset,
  uploadRemoteImageAssetFromSources,
  type SocialImageAssetProcessing,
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
  }): Promise<boolean> {
    return this.deps.storage.hasImageAsset(params);
  }

  uploadRemoteProfileImageAsset(params: {
    sourceUrl: string;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  }): Promise<SocialRemoteImageAsset> {
    return uploadRemoteImageAsset(this.deps, params);
  }

  uploadRemoteProfileImageAssetFromSources(params: {
    sourceUrls: Array<string | undefined>;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  }): Promise<SocialRemoteImageAsset & { sourceUrl: string }> {
    return uploadRemoteImageAssetFromSources(this.deps, params);
  }
}

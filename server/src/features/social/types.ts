import type { SocialAvatarNetwork } from "@app/common/features/social-media/utils/profile-assets";
import type { FunctionHandlerDeps } from "../core/handlers/types";

export type SocialRemoteImageAsset = {
  bytes: Uint8Array;
  contentType: string;
};

export interface SocialServiceInterface {
  fetchRemoteImageAsset(sourceUrl: string): Promise<SocialRemoteImageAsset>;
}

export type SocialImageAssetTransform = {
  width?: number;
  height?: number;
  resize?: "cover" | "contain" | "fill";
  quality?: number;
};

export interface SocialStorageInterface {
  hasImageAsset(params: {
    assetPath: string;
    contentType?: string;
  }): Promise<boolean>;
  uploadImageAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
  downloadTransformedImageAsset(params: {
    assetPath: string;
    transform: SocialImageAssetTransform;
  }): Promise<Uint8Array>;
}

export type SocialProfileAssetOperations = {
  buildUnavatarUrl: (params: {
    network: SocialAvatarNetwork;
    handle: string;
  }) => string;
  getSocialAvatarAssetPath: (params: {
    network: SocialAvatarNetwork;
    handle: string;
  }) => string;
  hasStoredImageAssetPath: (params: {
    deps: Pick<FunctionHandlerDeps, "services" | "storage">;
    assetPath: string;
    contentType?: string;
  }) => Promise<boolean>;
  uploadRemoteProfileImageAssetFromSources: (params: {
    deps: Pick<FunctionHandlerDeps, "services" | "storage">;
    sourceUrls: Array<string | undefined>;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  }) => Promise<{
    bytes: Uint8Array;
    contentType: string;
    sourceUrl: string;
  }>;
};

export type SocialImageAssetProcessing = {
  format: "webp";
  transform?: SocialImageAssetTransform;
};

import type { Effect } from "effect";
import type { SocialAvatarNetwork } from "@app/common/features/social-media/utils/profile-assets";
import type { FunctionHandlerDeps } from "../core/handlers/types";

export type SocialRemoteImageAsset = {
  bytes: Uint8Array;
  contentType: string;
};

export interface SocialServiceInterface {
  /** A stop also ends the request. */
  fetchRemoteImageAsset(
    sourceUrl: string,
  ): Effect.Effect<SocialRemoteImageAsset, unknown>;
}

export type SocialImageAssetTransform = {
  width?: number;
  height?: number;
  resize?: "cover" | "contain" | "fill";
  quality?: number;
};

/** A stop ends a download. An upload that started still finishes. */
export interface SocialStorageInterface {
  hasImageAsset(params: {
    assetPath: string;
    contentType?: string;
  }): Effect.Effect<boolean, unknown>;
  uploadImageAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Effect.Effect<void, unknown>;
  downloadTransformedImageAsset(params: {
    assetPath: string;
    transform: SocialImageAssetTransform;
  }): Effect.Effect<Uint8Array, unknown>;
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
  }) => Effect.Effect<boolean, unknown>;
  uploadRemoteProfileImageAssetFromSources: (params: {
    deps: Pick<FunctionHandlerDeps, "services" | "storage">;
    sourceUrls: Array<string | undefined>;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  }) => Effect.Effect<SocialRemoteImageAsset & { sourceUrl: string }, unknown>;
};

export type SocialImageAssetProcessing = {
  format: "webp";
  transform?: SocialImageAssetTransform;
};

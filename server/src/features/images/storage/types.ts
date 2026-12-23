import type { Effect } from "effect";
import type { ImageRenderTransform } from "~/features/core/utils/image-url";
import type { Json } from "@app/common/features/core/database/database.types";

export interface ImagesStorageInterface {
  uploadImageAsset(params: {
    storagePath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
  createSignedImageUploadUrl(storagePath: string): Promise<{
    signedUrl: string;
    token: string;
  }>;
  getTransformedImageUrl(
    storagePath: string,
    transform: ImageRenderTransform,
  ): string;
  downloadImageAsset(params: {
    bucket?: string;
    storagePath: string;
    transform?: ImageRenderTransform;
    throwOnError?: boolean;
  }): Promise<Blob | null>;
  downloadImageAssetEffect(params: {
    bucket?: string;
    storagePath: string;
    transform?: ImageRenderTransform;
    throwOnError?: boolean;
  }): Effect.Effect<Blob | null, unknown>;
  getContentEntity(entityId: string): Promise<ImageContentEntityRow | null>;
  upsertContentEntity(params: {
    id: string;
    userId: string;
    metadata: Json;
  }): Promise<void>;
  upsertUserContentEntity(params: {
    id: string;
    userId: string;
  }): Promise<void>;
}

export type ImageContentEntityRow = {
  id: string;
  type: string;
  user_id: string | null;
  metadata: unknown;
};

import type { YoutubeVideoContentType } from "@app/common/features/page-interactions/types";

export interface YoutubeStorageInterface {
  getContentEntity(entityId: string): Promise<YoutubeContentEntityRow | null>;
  upsertVideoContentEntity(params: {
    id: string;
    type: YoutubeVideoContentType;
    externalId: string;
    metadata: Record<string, unknown>;
    lifecycleStatus?: string;
  }): Promise<void>;
  hasImageAsset(assetPath: string): Promise<boolean>;
  uploadImageAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
}

export type YoutubeContentEntityRow = {
  id: string;
  type: string;
  external_id: string | null;
  metadata: unknown;
  lifecycle_status: string | null;
};

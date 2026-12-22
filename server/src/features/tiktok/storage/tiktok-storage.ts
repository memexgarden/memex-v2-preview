import type { BackendDatabaseClient } from "../../core/database/database";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/services/object-storage-service";

export interface TiktokContentEntityRow {
  id: string;
  type: string;
  external_id: string | null;
  metadata: unknown;
  user_id?: string | null;
}

export class TiktokStorage {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      objectStorage: ObjectStorageServiceInterface;
    },
  ) {}

  async getContentEntity(
    entityId: string,
  ): Promise<TiktokContentEntityRow | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("id, type, external_id, metadata, user_id")
      .eq("id", entityId)
      .maybeSingle();

    if (error) {
      throw error;
    }
    return data;
  }

  async uploadImageAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void> {
    const { error } = await this.deps.objectStorage.upload({
      bucket: "images",
      path: `images/${params.assetPath}`,
      body: params.bytes,
      contentType: params.contentType,
      upsert: true,
    });
    if (error) {
      throw error;
    }
  }

  async downloadImageAsset(storagePath: string): Promise<{
    bytes: Uint8Array;
    contentType: string;
  }> {
    const { data, error } = await this.deps.objectStorage.download({
      bucket: "images",
      path: storagePath,
    });
    if (error || !data) {
      throw error ?? new Error(`Image asset not found at "${storagePath}"`);
    }
    return {
      bytes: new Uint8Array(await data.arrayBuffer()),
      contentType: data.type,
    };
  }
}

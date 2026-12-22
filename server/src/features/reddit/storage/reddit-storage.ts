import type { BackendDatabaseClient } from "../../core/database/database";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/services/object-storage-service";

export interface RedditContentEntityRow {
  id: string;
  type: string;
  metadata: unknown;
  user_id: string | null;
}

export interface SubredditContentEntityRow {
  id: string;
  type: string;
  metadata: unknown;
}

export interface RedditStorageInterface {
  getRedditContentEntity(
    entityId: string,
  ): Promise<RedditContentEntityRow | null>;
  getSubredditContentEntity(
    entityId: string,
  ): Promise<SubredditContentEntityRow | null>;
  hasMediaAsset(assetPath: string): Promise<boolean>;
  uploadMediaAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
}

export class RedditStorage implements RedditStorageInterface {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      objectStorage: ObjectStorageServiceInterface;
    },
  ) {}

  async getRedditContentEntity(
    entityId: string,
  ): Promise<RedditContentEntityRow | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("id, type, metadata, user_id")
      .eq("id", entityId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async getSubredditContentEntity(
    entityId: string,
  ): Promise<SubredditContentEntityRow | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("id, type, metadata")
      .eq("id", entityId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async hasMediaAsset(assetPath: string): Promise<boolean> {
    const { data, error } = await this.deps.objectStorage.download({
      bucket: "images",
      path: `images/${assetPath}`,
    });

    return !error && data != null;
  }

  async uploadMediaAsset(params: {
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
}

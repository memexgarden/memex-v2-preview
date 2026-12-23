import { Effect } from "effect";
import type { ImageRenderTransform } from "~/features/core/utils/image-url";
import type { Json } from "@app/common/features/core/database/database.types";
import type { BackendDatabaseClient } from "../../core/database/database";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { ObjectStorageAccess } from "../../object-storage/types";
import type { ImageContentEntityRow, ImagesStorageInterface } from "./types";

export class ImagesStorage implements ImagesStorageInterface {
  constructor(
    private readonly deps: { db: BackendDatabaseClient } & ObjectStorageAccess,
  ) {}

  async uploadImageAsset(params: {
    storagePath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void> {
    const { error } = await this.deps.objectStorage.upload({
      bucket: "images",
      path: params.storagePath,
      body: params.bytes,
      contentType: params.contentType,
      upsert: true,
    });
    if (error) {
      throw error;
    }
  }

  async createSignedImageUploadUrl(storagePath: string): Promise<{
    signedUrl: string;
    token: string;
  }> {
    const { data, error } = await this.deps.objectStorage.createSignedUploadUrl(
      {
        bucket: "images",
        path: storagePath,
        upsert: true,
      },
    );
    if (error) {
      throw error;
    }
    if (!data?.signedUrl || !data.token) {
      throw new Error("Failed to create signed image upload URL");
    }
    return data;
  }

  downloadImageAssetEffect(params: {
    bucket?: string;
    storagePath: string;
    transform?: ImageRenderTransform;
    throwOnError?: boolean;
  }): Effect.Effect<Blob | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* Effect.tryPromise({
        try: (signal) =>
          this.deps.openObjectReads(signal).download({
            bucket: params.bucket ?? "images",
            path: params.storagePath,
            transform: params.transform,
          }),
        catch: (cause) => cause,
      });
      if (params.throwOnError && error && error.code !== "NoSuchKey") {
        return yield* Effect.fail(error);
      }
      return error ? null : data;
    });
  }

  downloadImageAsset(params: {
    bucket?: string;
    storagePath: string;
    transform?: ImageRenderTransform;
    throwOnError?: boolean;
  }): Promise<Blob | null> {
    return runBoundaryEffect(this.downloadImageAssetEffect(params));
  }

  getTransformedImageUrl(
    storagePath: string,
    transform: ImageRenderTransform,
  ): string {
    return this.deps.objectStorage.getPublicUrl({
      bucket: "images",
      path: storagePath,
      transform,
    });
  }

  async getContentEntity(
    entityId: string,
  ): Promise<ImageContentEntityRow | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("id, type, user_id, metadata")
      .eq("id", entityId)
      .maybeSingle();
    if (error) {
      throw error;
    }
    return data;
  }

  async upsertContentEntity(params: {
    id: string;
    userId: string;
    metadata: Json;
  }): Promise<void> {
    const { data: inserted, error: insertError } = await this.deps.db
      .from("content_entities")
      .upsert(
        {
          id: params.id,
          type: "image",
          user_id: params.userId,
          metadata: params.metadata,
        },
        { onConflict: "id", ignoreDuplicates: true },
      )
      .select("id")
      .maybeSingle();
    if (insertError) {
      throw insertError;
    }
    if (inserted) {
      return;
    }

    const { data: updated, error: updateError } = await this.deps.db
      .from("content_entities")
      .update({ metadata: params.metadata })
      .eq("id", params.id)
      .eq("user_id", params.userId)
      .eq("type", "image")
      .select("id")
      .maybeSingle();
    if (updateError) {
      throw updateError;
    }
    if (!updated) {
      throw new Error(`Content entity ${params.id} cannot be saved`);
    }
  }

  async upsertUserContentEntity(params: {
    id: string;
    userId: string;
  }): Promise<void> {
    const { error } = await this.deps.db
      .from("user_content_entities")
      // A library id can belong to another user's entry, so an existing
      // row is never rewritten.
      .upsert(
        {
          id: params.id,
          user_id: params.userId,
          content_id: params.id,
        },
        { onConflict: "id", ignoreDuplicates: true },
      );
    if (error) {
      throw error;
    }
  }
}

import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type { BackendDatabaseClient } from "../../core/database/database";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/types";
import type {
  ContentEnrichmentEntityRow,
  ContentEnrichmentStorageAsset,
  ContentEnrichmentPdfPageRow,
  ContentEnrichmentStorageInterface,
} from "./types";

export class ContentEnrichmentStorage implements ContentEnrichmentStorageInterface {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      objectStorage: ObjectStorageServiceInterface;
    },
  ) {}

  async getContentEntity(
    entityId: string,
  ): Promise<ContentEnrichmentEntityRow | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("id, type, metadata, lifecycle_status")
      .eq("id", entityId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async getContentEntityLifecycleStatus(
    entityId: string,
  ): Promise<string | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("lifecycle_status")
      .eq("id", entityId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data?.lifecycle_status ?? null;
  }

  async getContentEntityType(entityId: string): Promise<string | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("type")
      .eq("id", entityId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data?.type ?? null;
  }

  async hasContentEntity(entityId: string): Promise<boolean> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("id")
      .eq("id", entityId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data?.id != null;
  }

  async getSelectorPdfTargetId(selectorId: string): Promise<string | null> {
    const { data, error } = await this.deps.db
      .from("content_entities_relationships")
      .select("target_id")
      .eq("source_id", selectorId)
      .limit(1)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data?.target_id ?? null;
  }

  async downloadAsset(
    bucket: string,
    path: string,
  ): Promise<ContentEnrichmentStorageAsset | null> {
    const { data, error } = await this.deps.objectStorage.download({
      bucket: bucket,
      path: path,
    });

    if (error) {
      if (error.status === 404) return null;
      throw error;
    }

    return {
      bytes: new Uint8Array(await data.arrayBuffer()),
      contentType: data.type,
    };
  }

  async createSignedImageUploadUrl(storagePath: string): Promise<string> {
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

    if (!data?.signedUrl) {
      throw new Error("Failed to create signed image upload URL");
    }

    return data.signedUrl;
  }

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

  getMediaTranscriptionData(id: string): Effect.Effect<unknown, unknown> {
    return attempt((signal) =>
      this.deps.db
        .from("media_transcriptions")
        .select("data")
        .eq("id", id)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(
      Effect.flatMap(({ data, error }) =>
        error ? Effect.fail(error) : Effect.succeed(data?.data ?? null),
      ),
    );
  }

  async getFirstTwoPdfDocumentPages(
    contentEntityId: string,
  ): Promise<ContentEnrichmentPdfPageRow[]> {
    const { data, error } = await this.deps.db
      .from("pdf_document_pages")
      .select("page_number, text")
      .eq("content_entity_id", contentEntityId)
      .in("page_number", [1, 2])
      .order("page_number", { ascending: true });

    if (error) {
      throw error;
    }

    return data ?? [];
  }
}

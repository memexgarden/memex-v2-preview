import type { Effect } from "effect";
import type { Database } from "@app/common/features/core/database/database.types";
import type { BackendDatabaseClient } from "../../core/database/database";
import { attempt, databaseStep } from "../../core/utils/attempt";
import { toCommonJson } from "../../core/utils/to-common-json";
import type { PdfMetadata } from "../types";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/types";

type Tables = Database["public"]["Tables"];
type Functions = Database["public"]["Functions"];

function getErrorMessage(error: unknown) {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return String(error);
}

function throwStorageError(error: unknown, context: string) {
  if (!error) {
    return;
  }
  if (error instanceof Error) {
    if (!error.message.startsWith(`${context}:`)) {
      error.message = `${context}: ${error.message}`;
    }
    throw error;
  }
  const wrapped = new Error(`${context}: ${getErrorMessage(error)}`);
  wrapped.cause = error;
  if (error && typeof error === "object") {
    for (const key of ["code", "details", "hint"]) {
      if (key in error) {
        Object.assign(wrapped, { [key]: Reflect.get(error, key) });
      }
    }
  }
  throw wrapped;
}

export class PdfIngestionStorage {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      objectStorage: ObjectStorageServiceInterface;
    },
  ) {}

  async uploadObject({
    bucket,
    path,
    bytes,
    contentType,
    context,
    ownerUserId,
    pendingSourcePath,
  }: {
    bucket: string;
    path: string;
    bytes: Uint8Array;
    contentType: string;
    context?: string;
    ownerUserId?: string;
    pendingSourcePath?: string;
  }) {
    const { error } = await this.deps.objectStorage.upload({
      bucket: bucket,
      path: path,
      body: bytes,
      contentType: contentType,
      ownerUserId,
      pendingSourcePath,
      upsert: true,
    });
    throwStorageError(error, context ?? `Failed to upload ${contentType}`);
  }

  async downloadObject({ bucket, path }: { bucket: string; path: string }) {
    const { data, error } = await this.deps.objectStorage.download({
      bucket: bucket,
      path: path,
    });
    return { data, error };
  }

  async removeObjects({ bucket, paths }: { bucket: string; paths: string[] }) {
    const { error } = await this.deps.objectStorage.remove({
      bucket: bucket,
      paths: paths,
    });
    return error ?? null;
  }

  async moveObject({
    bucket,
    fromPath,
    toPath,
  }: {
    bucket: string;
    fromPath: string;
    toPath: string;
  }) {
    const { error } = await this.deps.objectStorage.move({
      bucket: bucket,
      fromPath: fromPath,
      toPath: toPath,
    });
    return error ?? null;
  }

  async getContentEntityMetadata(
    contentEntityId: string,
  ): Promise<PdfMetadata> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("metadata")
      .eq("id", contentEntityId)
      .maybeSingle();
    throwStorageError(error, "Failed to load content entity metadata");
    const metadata = data?.metadata;
    return metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? metadata
      : {};
  }

  async updateContentEntity(
    contentEntityId: string,
    patch: Tables["content_entities"]["Update"],
    context: string,
  ) {
    const { error } = await this.deps.db
      .from("content_entities")
      .update(patch)
      .eq("id", contentEntityId);
    if (error) {
      try {
        throwStorageError(error, context);
      } catch (wrapped) {
        return { error: wrapped };
      }
    }
    return { error: null };
  }

  /**
   * Writes only the named fields, so that a field that another run stored in
   * the meantime stays. Without the entity there is nothing to write.
   */
  mergeContentEntityMetadata({
    contentEntityId,
    previousMetadata,
    metadata,
    writeKeys,
    status,
  }: {
    contentEntityId: string;
    previousMetadata: PdfMetadata;
    metadata: PdfMetadata;
    writeKeys: string[];
    status?: string;
  }): Effect.Effect<void, unknown> {
    return attempt(async () => {
      const { error } = await this.deps.db.rpc(
        "memex_write_content_entity_metadata",
        {
          p_content_entity_id: contentEntityId,
          p_previous_metadata: toCommonJson(previousMetadata),
          p_metadata: toCommonJson(metadata),
          p_write_keys: writeKeys,
          p_updated_at: new Date().toISOString(),
          ...(status ? { p_status: status } : {}),
        },
      );
      if (error?.message.startsWith("Content entity not found")) return;
      throwStorageError(error, "Failed to patch content entity metadata");
    });
  }

  async findPdfContentEntityById(contentEntityId: string) {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select(
        "id, type, external_id, user_id, metadata, lifecycle_status, created_at, updated_at",
      )
      .eq("id", contentEntityId)
      .eq("type", "pdf")
      .maybeSingle();
    throwStorageError(error, "Failed to look up final PDF entity by id");
    return data ?? null;
  }

  async findPdfContentEntityByFingerprint(fingerprint: string) {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select(
        "id, type, external_id, user_id, metadata, lifecycle_status, created_at, updated_at",
      )
      .eq("type", "pdf")
      .eq("external_id", fingerprint)
      .maybeSingle();
    throwStorageError(
      error,
      "Failed to look up final PDF entity by fingerprint",
    );
    return data ?? null;
  }

  async insertContentEntity(row: Tables["content_entities"]["Insert"]) {
    const { error } = await this.deps.db.from("content_entities").insert(row);
    throwStorageError(error, "Failed to insert canonical PDF entity");
  }

  async deleteContentEntity(contentEntityId: string) {
    const { error } = await this.deps.db
      .from("content_entities")
      .delete()
      .eq("id", contentEntityId);
    throwStorageError(
      error,
      "Failed to delete superseded provisional PDF entity",
    );
  }

  findActiveIngestionJob(
    contentEntityId: string,
  ): Effect.Effect<
    Pick<
      Tables["pdf_ingestion_jobs"]["Row"],
      "id" | "source_storage_path" | "options"
    > | null,
    unknown
  > {
    return attempt(async (signal) => {
      const { data, error } = await this.deps.db
        .from("pdf_ingestion_jobs")
        .select("id, source_storage_path, options")
        .eq("content_entity_id", contentEntityId)
        .in("status", ["pending", "running"])
        .order("created_at", { ascending: false })
        .limit(1)
        .abortSignal(signal)
        .maybeSingle();
      throwStorageError(error, "Failed to look up PDF ingestion job");
      return data ?? null;
    });
  }

  /** Where an earlier run of the same save put the source of its PDF. */
  findSourcePathOfRequest(params: {
    userId: string;
    processingRequestId: string;
  }): Effect.Effect<string | null, unknown> {
    return attempt(async () => {
      const { data, error } = await this.deps.db
        .from("pdf_ingestion_jobs")
        .select("source_storage_path")
        .eq("user_id", params.userId)
        .eq("options->>processing_request_id", params.processingRequestId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      throwStorageError(error, "Failed to look up the PDF source of a save");
      return data?.source_storage_path ?? null;
    });
  }

  async listUnfinishedIngestionJobs(updatedSince: string) {
    const { data, error } = await this.deps.db
      .from("pdf_ingestion_jobs")
      .select("id")
      .in("status", ["pending", "running"])
      .gte("updated_at", updatedSince)
      .order("created_at", { ascending: true });
    throwStorageError(error, "Failed to list unfinished PDF ingestion jobs");
    return data ?? [];
  }

  listOldIngestionJobs(params: {
    updatedBefore: string;
    limit: number;
  }): Effect.Effect<string[], unknown> {
    return attempt(async (signal) => {
      const { data, error } = await this.deps.db
        .from("pdf_ingestion_jobs")
        .select("id")
        .in("status", ["pending", "running"])
        .lt("updated_at", params.updatedBefore)
        .order("updated_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(params.limit)
        .abortSignal(signal);
      throwStorageError(error, "Failed to list old PDF ingestion jobs");
      return (data ?? []).map(({ id }) => id);
    });
  }

  async insertIngestionJob(row: Tables["pdf_ingestion_jobs"]["Insert"]) {
    const { data, error } = await this.deps.db
      .from("pdf_ingestion_jobs")
      .insert(row)
      .select("id")
      .single();
    throwStorageError(error, "Failed to create PDF ingestion job");
    return data;
  }

  async getIngestionJob(jobId: string) {
    const { data, error } = await this.deps.db
      .from("pdf_ingestion_jobs")
      .select(
        "id, user_id, content_entity_id, status, model, transcription_prompt, source_storage_path, include_extracted_images, processed_pages, total_pages, usage, started_at, updated_at, options",
      )
      .eq("id", jobId)
      .maybeSingle();
    throwStorageError(error, "Failed to fetch PDF ingestion job");
    return data ?? null;
  }

  /** Is false when no job matched. */
  updateIngestionJob(
    jobId: string,
    patch: Tables["pdf_ingestion_jobs"]["Update"],
    context: string,
    /** Writes only while the job still has this `updated_at`. */
    unchangedSince?: string,
  ): Effect.Effect<boolean, unknown> {
    return databaseStep(async () => {
      const update = this.deps.db
        .from("pdf_ingestion_jobs")
        .update(patch)
        .eq("id", jobId);
      const { data, error } = await (
        unchangedSince ? update.eq("updated_at", unchangedSince) : update
      ).select("id");
      throwStorageError(error, context);
      return (data ?? []).length > 0;
    });
  }

  async linkUserContent(row: Tables["user_content_entities"]["Insert"]) {
    const { error } = await this.deps.db
      .from("user_content_entities")
      .upsert(row, {
        onConflict: "user_id,content_id",
        ignoreDuplicates: true,
      });
    throwStorageError(error, "Failed to link user to final PDF entity");
  }

  async listDocumentPagesForMetadata(
    contentEntityId: string,
    requiredPageCount: number,
  ) {
    const { data, error } = await this.deps.db
      .from("pdf_document_pages")
      .select("page_number, text")
      .eq("content_entity_id", contentEntityId)
      .lte("page_number", requiredPageCount)
      .order("page_number", { ascending: true });
    throwStorageError(
      error,
      "Failed to load PDF pages for metadata extraction",
    );
    return data ?? [];
  }

  async upsertDocumentPage(row: Tables["pdf_document_pages"]["Insert"]) {
    const { error } = await this.deps.db
      .from("pdf_document_pages")
      .upsert(row, { onConflict: "content_entity_id,page_number" });
    throwStorageError(error, "Failed to upsert PDF page text");
  }

  /** The unfinished saves of a PDF, and the save that started its job. */
  async listProcessingRequests(params: {
    contentEntityId: string;
    jobRequestId?: string;
  }) {
    const ofEntity = `and(content_entity_id.eq.${params.contentEntityId},content_type.eq.pdf,overall_status.in.(queued,running))`;
    const { data, error } = await this.deps.db
      .from("content_processing_requests")
      .select("id, user_id, overall_status, auto_tagging_status")
      .or(
        params.jobRequestId
          ? `${ofEntity},id.eq.${params.jobRequestId}`
          : ofEntity,
      );
    throwStorageError(
      error,
      "Failed to fetch the processing requests of a PDF",
    );
    return data ?? [];
  }

  async seedPageJobs(args: Functions["seed_pdf_ingestion_page_jobs"]["Args"]) {
    const { error } = await this.deps.db.rpc(
      "seed_pdf_ingestion_page_jobs",
      args,
    );
    throwStorageError(error, "Failed to seed PDF ingestion page jobs");
  }

  async syncPageJobsFromPages(jobId: string) {
    const { error } = await this.deps.db.rpc(
      "sync_pdf_ingestion_page_jobs_from_pages",
      { p_ingestion_job_id: jobId },
    );
    throwStorageError(
      error,
      "Failed to sync PDF ingestion page jobs from existing pages",
    );
  }

  async applyPageJobOutcomes(
    args: Functions["apply_pdf_ingestion_page_job_outcomes"]["Args"],
  ) {
    const { error } = await this.deps.db.rpc(
      "apply_pdf_ingestion_page_job_outcomes",
      args,
    );
    throwStorageError(error, "Failed to apply PDF ingestion page job outcomes");
  }

  async claimPageJobs(
    args: Functions["claim_pdf_ingestion_page_jobs"]["Args"],
  ) {
    const { data, error } = await this.deps.db.rpc(
      "claim_pdf_ingestion_page_jobs",
      args,
    );
    throwStorageError(error, "Failed to claim PDF ingestion page jobs");
    return data ?? [];
  }

  async summarizePageJobs(jobId: string) {
    const { data, error } = await this.deps.db.rpc(
      "summarize_pdf_ingestion_page_jobs",
      { p_ingestion_job_id: jobId },
    );
    throwStorageError(error, "Failed to summarize PDF ingestion page jobs");
    return data ?? [];
  }
}

export type PdfIngestionStorageInterface = Pick<
  PdfIngestionStorage,
  keyof PdfIngestionStorage
>;

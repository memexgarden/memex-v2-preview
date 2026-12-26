import { Effect } from "effect";
import { ObjectStorageError } from "@app/common/features/object-storage/types";
import { attempt, databaseStep } from "../../core/utils/attempt";
import type { PdfIngestionStorageInterface } from "./pdf-ingestion-storage";
import type { PdfMetadata, PdfStoredContentEntity } from "../types";

type StorageMethod = keyof PdfIngestionStorageInterface;
type Input<Method extends StorageMethod> = Parameters<
  PdfIngestionStorageInterface[Method]
>[0];
type JobInsert = Input<"insertIngestionJob">;
type JobRow = Required<{
  [Key in keyof JobInsert]: Exclude<JobInsert[Key], undefined>;
}>;
type PageJobRow = {
  id: string;
  ingestion_job_id: string;
  page_number: number;
  status: string;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  finished_at: string | null;
};
type Failure = { error: unknown; when?: (...args: unknown[]) => boolean };

type ObjectError = Awaited<
  ReturnType<PdfIngestionStorageInterface["moveObject"]>
>;

const CREATED_AT = "2026-04-26T11:00:00.000Z";

const objectNotFound = () =>
  new ObjectStorageError("Object not found", 404, "NoSuchKey");

function toBlob(bytes: Uint8Array): Blob {
  return new Blob([new Uint8Array(bytes)]);
}

/**
 * Holds the rows and objects of the PDF ingestion in memory, and claims, seeds
 * and summarizes page jobs as the database functions do. The unit tests of the
 * Logic use it because they run without a database; the backend end-to-end
 * tests cover the real Storage.
 */
export class TestPdfIngestionStorage implements PdfIngestionStorageInterface {
  readonly objects = new Map<string, Uint8Array>();
  readonly entities = new Map<string, PdfStoredContentEntity>();
  readonly jobs = new Map<string, JobRow>();
  readonly pageJobs: PageJobRow[] = [];
  readonly pages = new Map<string, string>();
  readonly libraryRows: Input<"linkUserContent">[] = [];
  readonly requests: Awaited<
    ReturnType<PdfIngestionStorageInterface["listProcessingRequests"]>
  > = [];
  private readonly failures = new Map<StorageMethod, Failure[]>();

  failNext(
    method: StorageMethod,
    error: unknown,
    when?: Failure["when"],
  ): void {
    this.failures.set(method, [
      ...(this.failures.get(method) ?? []),
      { error, when },
    ]);
  }

  addEntity(
    entity: Partial<PdfStoredContentEntity> & { id: string },
  ): PdfStoredContentEntity {
    const row = {
      type: "pdf",
      external_id: null,
      user_id: null,
      metadata: {},
      lifecycle_status: "indexing-started",
      created_at: CREATED_AT,
      updated_at: CREATED_AT,
      ...entity,
    } as PdfStoredContentEntity;
    this.entities.set(row.id, row);
    return row;
  }

  addJob(
    job: Partial<JobRow> & { id: string; content_entity_id: string },
  ): JobRow {
    const row: JobRow = {
      created_at: CREATED_AT,
      error_message: null,
      finished_at: null,
      include_extracted_images: false,
      model: "",
      options: {},
      processed_pages: 0,
      source_storage_path: `${job.content_entity_id}/${job.content_entity_id}.pdf`,
      started_at: null,
      status: "pending",
      total_pages: 0,
      transcription_prompt: "",
      updated_at: CREATED_AT,
      usage: {},
      user_id: "user-1",
      ...job,
    };
    this.jobs.set(row.id, row);
    return row;
  }

  object(bucket: string, path: string): Uint8Array | undefined {
    return this.objects.get(`${bucket}/${path}`);
  }

  page(contentEntityId: string, pageNumber: number): string | undefined {
    return this.pages.get(`${contentEntityId}:${pageNumber}`);
  }

  async uploadObject(input: Input<"uploadObject">) {
    this.throwFailure("uploadObject", input);
    this.objects.set(`${input.bucket}/${input.path}`, input.bytes);
    if (input.pendingSourcePath) {
      this.objects.delete(`${input.bucket}/${input.pendingSourcePath}`);
    }
  }

  async downloadObject({ bucket, path }: { bucket: string; path: string }) {
    const error = this.takeFailure("downloadObject", { bucket, path });
    const bytes = this.object(bucket, path);
    return {
      data: bytes && !error ? toBlob(bytes) : null,
      error: error ?? (bytes ? null : objectNotFound()),
    } as Awaited<ReturnType<PdfIngestionStorageInterface["downloadObject"]>>;
  }

  async removeObjects({ bucket, paths }: { bucket: string; paths: string[] }) {
    const error = this.takeFailure("removeObjects", { bucket, paths });
    if (error) return error as ObjectError;
    for (const path of paths) this.objects.delete(`${bucket}/${path}`);
    return null;
  }

  async moveObject(input: Input<"moveObject">) {
    const error = this.takeFailure("moveObject", input);
    if (error) return error as ObjectError;
    const { bucket, fromPath, toPath } = input;
    const bytes = this.object(bucket, fromPath);
    if (!bytes) return objectNotFound();
    this.objects.set(`${bucket}/${toPath}`, bytes);
    this.objects.delete(`${bucket}/${fromPath}`);
    return null;
  }

  async getContentEntityMetadata(contentEntityId: string) {
    this.throwFailure("getContentEntityMetadata", contentEntityId);
    return { ...(this.entities.get(contentEntityId)?.metadata as PdfMetadata) };
  }

  async updateContentEntity(
    contentEntityId: string,
    patch: Parameters<PdfIngestionStorageInterface["updateContentEntity"]>[1],
  ) {
    const error = this.takeFailure(
      "updateContentEntity",
      contentEntityId,
      patch,
    );
    if (error) return { error };
    const row = this.entities.get(contentEntityId);
    if (row) {
      this.entities.delete(contentEntityId);
      const updated = { ...row, ...patch } as PdfStoredContentEntity;
      this.entities.set(updated.id, updated);
    }
    return { error: null };
  }

  mergeContentEntityMetadata(
    input: Input<"mergeContentEntityMetadata">,
  ): Effect.Effect<void, unknown> {
    return attempt(async () => {
      this.throwFailure("mergeContentEntityMetadata", input);
      const row = this.entities.get(input.contentEntityId);
      if (!row) return;
      const metadata = { ...(row.metadata as PdfMetadata) };
      for (const key of input.writeKeys) {
        if (input.metadata[key] === undefined) delete metadata[key];
        else metadata[key] = input.metadata[key];
      }
      this.entities.set(row.id, {
        ...row,
        metadata: metadata as PdfStoredContentEntity["metadata"],
        lifecycle_status: input.status ?? row.lifecycle_status,
      });
    });
  }

  async findPdfContentEntityById(contentEntityId: string) {
    this.throwFailure("findPdfContentEntityById", contentEntityId);
    return this.entities.get(contentEntityId) ?? null;
  }

  async findPdfContentEntityByFingerprint(fingerprint: string) {
    return (
      [...this.entities.values()].find(
        (row) => row.external_id === fingerprint,
      ) ?? null
    );
  }

  async insertContentEntity(row: Input<"insertContentEntity">) {
    this.throwFailure("insertContentEntity", row);
    this.addEntity(row as PdfStoredContentEntity);
  }

  async deleteContentEntity(contentEntityId: string) {
    this.entities.delete(contentEntityId);
  }

  private activeJobOf(contentEntityId: string) {
    return [...this.jobs.values()].find(
      (row) =>
        row.content_entity_id === contentEntityId &&
        ["pending", "running"].includes(row.status),
    );
  }

  findActiveIngestionJob(contentEntityId: string) {
    return Effect.sync(() => {
      const job = this.activeJobOf(contentEntityId);
      return job
        ? {
            id: job.id,
            source_storage_path: job.source_storage_path,
            options: job.options,
          }
        : null;
    });
  }

  findSourcePathOfRequest(
    input: Input<"findSourcePathOfRequest">,
  ): Effect.Effect<string | null, unknown> {
    return attempt(async () => {
      const job = [...this.jobs.values()].findLast(
        ({ options, user_id }) =>
          user_id === input.userId &&
          (options as PdfMetadata).processing_request_id ===
            input.processingRequestId,
      );
      return job?.source_storage_path ?? null;
    });
  }

  async listUnfinishedIngestionJobs(updatedSince: string) {
    return [...this.jobs.values()]
      .filter(
        (row) =>
          ["pending", "running"].includes(row.status) &&
          row.updated_at >= updatedSince,
      )
      .map(({ id }) => ({ id }));
  }

  listOldIngestionJobs({
    updatedBefore,
    limit,
  }: Parameters<PdfIngestionStorageInterface["listOldIngestionJobs"]>[0]) {
    return attempt(async () =>
      [...this.jobs.values()]
        .filter(
          (row) =>
            ["pending", "running"].includes(row.status) &&
            row.updated_at < updatedBefore,
        )
        .slice(0, limit)
        .map(({ id }) => id),
    );
  }

  async insertIngestionJob(row: JobInsert) {
    this.throwFailure("insertIngestionJob", row);
    if (this.activeJobOf(row.content_entity_id)) {
      throw Object.assign(new Error("duplicate key value"), { code: "23505" });
    }
    const { id } = this.addJob({
      ...(row as Partial<JobRow> & { content_entity_id: string }),
      id: `job-${this.jobs.size + 1}`,
    });
    return { id };
  }

  async getIngestionJob(jobId: string) {
    this.throwFailure("getIngestionJob", jobId);
    const job = this.jobs.get(jobId);
    return job ? { ...job } : null;
  }

  updateIngestionJob(
    jobId: string,
    patch: Parameters<PdfIngestionStorageInterface["updateIngestionJob"]>[1],
  ) {
    return databaseStep(async () => {
      this.throwFailure("updateIngestionJob", jobId, patch);
      const job = this.jobs.get(jobId);
      if (job) this.jobs.set(jobId, { ...job, ...patch } as JobRow);
      return job != null;
    });
  }

  async linkUserContent(row: Input<"linkUserContent">) {
    this.libraryRows.push(row);
  }

  async listDocumentPagesForMetadata(contentEntityId: string, count: number) {
    const rows: Array<{ page_number: number; text: string }> = [];
    for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
      const text = this.page(contentEntityId, pageNumber);
      if (text !== undefined) rows.push({ page_number: pageNumber, text });
    }
    return rows;
  }

  async upsertDocumentPage(row: Input<"upsertDocumentPage">) {
    this.throwFailure("upsertDocumentPage", row);
    this.pages.set(
      `${row.content_entity_id}:${row.page_number}`,
      row.text ?? "",
    );
  }

  async listProcessingRequests() {
    return this.requests;
  }

  async seedPageJobs(args: Input<"seedPageJobs">) {
    this.throwFailure("seedPageJobs", args);
    for (let page = 1; page <= args.p_total_pages; page += 1) {
      const id = `${args.p_ingestion_job_id}-page-${page}`;
      if (this.pageJobs.some((row) => row.id === id)) continue;
      this.pageJobs.push({
        id,
        ingestion_job_id: args.p_ingestion_job_id,
        page_number: page,
        status: page <= (args.p_completed_pages ?? 0) ? "completed" : "pending",
        attempts: 0,
        max_attempts: args.p_default_max_attempts ?? 5,
        last_error: null,
        next_retry_at: null,
        finished_at: null,
      });
    }
  }

  async syncPageJobsFromPages(jobId: string) {
    const contentEntityId = this.jobs.get(jobId)?.content_entity_id ?? "";
    for (const row of this.pageJobs) {
      if (
        row.ingestion_job_id === jobId &&
        this.page(contentEntityId, row.page_number) !== undefined
      ) {
        row.status = "completed";
      }
    }
  }

  async applyPageJobOutcomes(args: Input<"applyPageJobOutcomes">) {
    this.throwFailure("applyPageJobOutcomes", args);
    for (const row of this.pageJobs) {
      if (args.p_completed_page_job_ids?.includes(row.id)) {
        row.status = "completed";
      }
    }
    const updates = (args.p_failed_updates ?? []) as Array<
      Partial<PageJobRow> & { page_job_id: string }
    >;
    for (const { page_job_id, ...update } of updates) {
      const row = this.pageJobs.find(({ id }) => id === page_job_id);
      if (row) Object.assign(row, update);
    }
  }

  async claimPageJobs(args: Input<"claimPageJobs">) {
    this.throwFailure("claimPageJobs", args);
    const claimed = this.pageJobs
      .filter(
        (row) =>
          ["pending", "running"].includes(row.status) &&
          !row.next_retry_at &&
          this.jobs.get(row.ingestion_job_id)?.status === "running" &&
          (args.p_ingestion_job_id === undefined ||
            row.ingestion_job_id === args.p_ingestion_job_id),
      )
      .slice(0, args.p_limit);
    return claimed.map((row) => {
      const job = this.jobs.get(row.ingestion_job_id)!;
      const claimedFromStatus = row.status;
      row.status = "running";
      return {
        attempts: row.attempts,
        claimed_from_status: claimedFromStatus,
        content_entity_id: job.content_entity_id,
        include_extracted_images: job.include_extracted_images,
        ingestion_job_id: job.id,
        max_attempts: row.max_attempts,
        model: job.model,
        page_job_id: row.id,
        page_number: row.page_number,
        source_storage_path: job.source_storage_path,
        transcription_prompt: job.transcription_prompt,
      };
    });
  }

  async summarizePageJobs(jobId: string) {
    const rows = this.pageJobs.filter((row) => row.ingestion_job_id === jobId);
    const count = (status: string) =>
      rows.filter((row) => row.status === status).length;
    return [
      {
        total_count: rows.length,
        completed_count: count("completed"),
        pending_count: count("pending"),
        running_count: count("running"),
        failed_count: count("failed"),
        first_failed_error:
          rows.find((row) => row.status === "failed")?.last_error ?? "",
      },
    ];
  }

  private takeFailure(method: StorageMethod, ...args: unknown[]): unknown {
    const failures = this.failures.get(method) ?? [];
    const index = failures.findIndex(({ when }) => !when || when(...args));
    if (index < 0) return null;
    return failures.splice(index, 1)[0].error;
  }

  private throwFailure(method: StorageMethod, ...args: unknown[]): void {
    const error = this.takeFailure(method, ...args);
    if (error) throw error;
  }
}

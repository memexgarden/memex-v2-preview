import { describe, expect, it } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
  paperRecording,
  recordedChat,
} from "../utils/test-pdf-ingestion-deps";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";

function setupPdfIngestionTest() {
  const logger = createLogRecorder();
  const test = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  return { ...test, logic: new PdfIngestionLogic(test.deps) };
}

const FINGERPRINT = paperRecording.source.sha256;
const SOURCE_URL = "https://arxiv.org/pdf/2406.00693v2.pdf";
const input = { jobId: "job-1", pageJobMaxAttempts: 5 };

function setupQueuedPaper(options: Record<string, string> = {}) {
  const test = setupPdfIngestionTest();
  test.storage.addEntity({
    id: "saved-paper",
    metadata: { title: "2406.00693v2", source_urls: ["https://arxiv.org/a"] },
  });
  const job = test.storage.addJob({
    id: "job-1",
    content_entity_id: "saved-paper",
    source_storage_path: "uploads/2406.00693v2.pdf",
    options,
  });
  test.storage.objects.set(`pdf-assets/${job.source_storage_path}`, paperBytes);
  return test;
}

describe("PDF job initialization", () => {
  it("marks the job as running, stores the file metadata and seeds each page", async () => {
    const { logic, storage, documents } = setupQueuedPaper();

    await expect(
      runBoundaryEffect(logic.initializePdfIngestionJob(input)),
    ).resolves.toEqual({
      success: true,
      status: "running",
      message: "Initialized 12 PDF pages",
    });

    expect(storage.jobs.get("job-1")).toMatchObject({
      status: "running",
      total_pages: 12,
      started_at: expect.any(String),
    });
    expect(storage.entities.get("saved-paper")).toMatchObject({
      external_id: FINGERPRINT,
      metadata: { page_count: 12, canonical_fingerprint: FINGERPRINT },
    });
    expect(storage.pageJobs).toHaveLength(12);
    expect(documents).toEqual({ opened: 1, destroyed: 1 });
  });

  it.each([
    ["completed", 12, "Job already completed"],
    ["failed", 0, "Job already finalized with status failed"],
    ["cancelled", 0, "Job already finalized with status cancelled"],
    ["running", 12, "Job already initialized"],
  ])("leaves a %s job alone", async (status, totalPages, message) => {
    const { logic, storage, documents } = setupQueuedPaper();
    Object.assign(storage.jobs.get("job-1")!, {
      status,
      total_pages: totalPages,
    });

    await expect(
      runBoundaryEffect(logic.initializePdfIngestionJob(input)),
    ).resolves.toEqual({
      success: true,
      status: "noop",
      message,
    });
    expect(documents.opened).toBe(0);
  });

  it("stores the page jobs that a stopped worker did not store", async () => {
    const { logic, storage } = setupQueuedPaper();
    Object.assign(storage.jobs.get("job-1")!, {
      status: "running",
      total_pages: 12,
    });
    storage.pages.set("saved-paper:1", recordedChat("page", 1).content);

    await runBoundaryEffect(logic.initializePdfIngestionJob(input));

    expect(storage.pageJobs.map(({ status }) => status)).toEqual([
      "completed",
      ...Array.from({ length: 11 }, () => "pending"),
    ]);
  });

  it("does not open a PDF again that stopped the worker at each attempt", async () => {
    const { logic, storage, documents } = setupQueuedPaper();
    Object.assign(storage.jobs.get("job-1")!, {
      status: "running",
      options: { initialization_attempts: 5 },
    });

    await expect(
      runBoundaryEffect(logic.initializePdfIngestionJob(input)),
    ).resolves.toMatchObject({ status: "failed" });
    expect(documents.opened).toBe(0);
    expect(storage.jobs.get("job-1")?.status).toBe("failed");
  });

  it("reports a job that no longer exists", async () => {
    const { logic } = setupPdfIngestionTest();
    await expect(
      runBoundaryEffect(logic.initializePdfIngestionJob(input)),
    ).resolves.toEqual({
      success: true,
      status: "noop",
      message: "Job not found",
    });
  });

  it("finds the source in the legacy bucket", async () => {
    const { logic, storage } = setupQueuedPaper();
    storage.objects.clear();
    storage.objects.set("images/uploads/2406.00693v2.pdf", paperBytes);

    await expect(
      runBoundaryEffect(logic.initializePdfIngestionJob(input)),
    ).resolves.toMatchObject({ status: "running" });
  });

  it("restores a lost source from its URL", async () => {
    const { logic, storage, sourceResponses } = setupQueuedPaper({
      source_url: SOURCE_URL,
    });
    storage.objects.clear();
    sourceResponses.set(SOURCE_URL, { status: 200, bytes: paperBytes });

    await expect(
      runBoundaryEffect(logic.initializePdfIngestionJob(input)),
    ).resolves.toMatchObject({ status: "running" });
    expect(storage.object("pdf-assets", "uploads/2406.00693v2.pdf")).toEqual(
      paperBytes,
    );
  });

  it("marks the job and the entity as failed when the source is gone", async () => {
    const { logic, storage } = setupQueuedPaper({ source_url: "file:///a" });
    storage.objects.clear();

    await expect(
      runBoundaryEffect(logic.initializePdfIngestionJob(input)),
    ).resolves.toEqual({
      success: false,
      status: "failed",
      message: "Object not found",
    });
    expect(storage.jobs.get("job-1")).toMatchObject({
      status: "failed",
      error_message: "Object not found",
      finished_at: expect.any(String),
    });
    expect(storage.entities.get("saved-paper")).toMatchObject({
      lifecycle_status: "failed",
      metadata: { title: "2406.00693v2", ingestion_error: "Object not found" },
    });
  });

  it("keeps the fingerprint in the metadata when another entity owns it", async () => {
    const { logic, storage, logger } = setupQueuedPaper();
    storage.failNext(
      "updateContentEntity",
      { code: "23505", message: "duplicate key value" },
      (_id, patch) => "external_id" in (patch as object),
    );

    await expect(
      runBoundaryEffect(logic.initializePdfIngestionJob(input)),
    ).resolves.toMatchObject({ status: "running" });
    expect(storage.entities.get("saved-paper")).toMatchObject({
      external_id: null,
      metadata: { pdf_source_fingerprint: FINGERPRINT },
    });
    expect(logger.entries.filter(({ level }) => level === "warn")).toHaveLength(
      1,
    );
  });

  it("opens a PDF again when a stop lost what it shows", async () => {
    const { logic, storage } = setupQueuedPaper();
    storage.mergeContentEntityMetadata = async () => {
      // The process ends here, so no later write of this run arrives.
      storage.updateIngestionJob = async () => {};
    };
    await runBoundaryEffect(logic.initializePdfIngestionJob(input));
    Reflect.deleteProperty(storage, "mergeContentEntityMetadata");
    Reflect.deleteProperty(storage, "updateIngestionJob");

    await runBoundaryEffect(logic.initializePdfIngestionJob(input));

    expect(storage.entities.get("saved-paper")?.metadata).toMatchObject({
      page_count: 12,
      canonical_fingerprint: FINGERPRINT,
    });
  });

  it("keeps a failed job open until its PDF shows the failure", async () => {
    const { logic, storage } = setupQueuedPaper();
    storage.objects.clear();
    const lost = new Error("fetch failed");
    for (let write = 0; write < 3; write += 1) {
      storage.failNext("mergeContentEntityMetadata", lost);
    }

    await expect(
      runBoundaryEffect(logic.initializePdfIngestionJob(input)),
    ).rejects.toThrow("fetch failed");
    expect(storage.jobs.get("job-1")?.status).toBe("running");

    await runBoundaryEffect(logic.initializePdfIngestionJob(input));
    expect(storage.jobs.get("job-1")?.status).toBe("failed");
    expect(storage.entities.get("saved-paper")?.lifecycle_status).toBe(
      "failed",
    );
  });

  describe("with a provisional identity", () => {
    const provisional = { provisional_content_entity_id: "saved-paper" };

    it("gives the entity its canonical ID and moves the source to it", async () => {
      const { logic, storage } = setupQueuedPaper(provisional);

      const result = await runBoundaryEffect(
        logic.initializePdfIngestionJob(input),
      );

      const id = result.contentEntityId!;
      expect(result.status).toBe("running");
      expect(storage.entities.has("saved-paper")).toBe(false);
      expect(storage.entities.get(id)).toMatchObject({
        external_id: FINGERPRINT,
        metadata: { page_count: 12, canonical_fingerprint: FINGERPRINT },
      });
      expect(storage.object("pdf-assets", `${id}/${id}.pdf`)).toEqual(
        paperBytes,
      );
      expect(storage.jobs.get("job-1")).toMatchObject({
        content_entity_id: id,
        source_storage_path: `${id}/${id}.pdf`,
        options: {
          identity_status: "resolved",
          provisional_content_entity_id: "saved-paper",
          final_content_entity_id: id,
        },
      });
    });

    it("merges into the known PDF, links the user and cancels the job", async () => {
      const { logic, storage, searchIndexCalls } =
        setupQueuedPaper(provisional);
      storage.addEntity({
        id: "known-paper",
        external_id: FINGERPRINT,
        metadata: { source_urls: ["https://arxiv.org/b"] },
      });

      await expect(
        runBoundaryEffect(logic.initializePdfIngestionJob(input)),
      ).resolves.toEqual({
        success: true,
        status: "noop",
        message: "PDF already exists; provisional job superseded",
        contentEntityId: "known-paper",
      });

      expect(storage.entities.has("saved-paper")).toBe(false);
      expect(storage.entities.get("known-paper")?.metadata).toMatchObject({
        source_urls: ["https://arxiv.org/a", "https://arxiv.org/b"],
        canonical_fingerprint: FINGERPRINT,
      });
      expect(storage.libraryRows).toEqual([
        {
          id: expect.any(String),
          user_id: "user-1",
          content_id: "known-paper",
        },
      ]);
      expect(storage.jobs.get("job-1")).toMatchObject({
        content_entity_id: "known-paper",
        status: "cancelled",
        options: { identity_status: "superseded" },
      });
      expect(searchIndexCalls).toEqual([
        { call: "sync-users", contentId: "known-paper" },
        { call: "delete-points", contentId: "saved-paper" },
      ]);
      expect(storage.pageJobs).toEqual([]);
    });

    it("captures a failed search update and fails the job", async () => {
      const { logic, storage, searchFailure, capturedErrors } =
        setupQueuedPaper(provisional);
      storage.addEntity({ id: "known-paper", external_id: FINGERPRINT });
      searchFailure.error = new Error("search index is down");

      await expect(
        runBoundaryEffect(logic.initializePdfIngestionJob(input)),
      ).resolves.toMatchObject({
        status: "failed",
        message: "search index is down",
      });
      expect(capturedErrors).toEqual([
        {
          error: searchFailure.error,
          details: {
            context: "pdf-ingestion:link-user-to-final-pdf:qdrant-sync",
            extras: { userId: "user-1", contentId: "known-paper" },
          },
        },
      ]);
    });
  });
});

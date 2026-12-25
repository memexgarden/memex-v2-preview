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
import type { PdfIngestionInitializeInput } from "../types";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";

function setupPdfIngestionTest() {
  const logger = createLogRecorder();
  const test = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  const logic = new PdfIngestionLogic(test.deps);
  const startedJobs: string[] = [];
  const initializeSource = (payload: PdfIngestionInitializeInput) =>
    runBoundaryEffect(
      logic.initializePdfSource({
        payload,
        startIngestion: (jobId) => startedJobs.push(jobId),
      }),
    );
  return { ...test, initializeSource, startedJobs };
}

const FINGERPRINT = paperRecording.source.sha256;
const PENDING_PATH = "pending/upload-1/2406.00693v2.pdf";
const SOURCE_URL = "https://arxiv.org/pdf/2406.00693v2.pdf";
const uploadedSource = {
  userId: "user-1",
  sourceStorage: { storagePath: PENDING_PATH, bucket: "pdf-assets" as const },
};

function setupUploadedPaper() {
  const test = setupPdfIngestionTest();
  test.storage.objects.set(`pdf-assets/${PENDING_PATH}`, paperBytes);
  return test;
}

describe("PDF source initialization", () => {
  it("turns a new upload into a canonical entity with a seeded job", async () => {
    const { initializeSource, storage, documents, startedJobs } =
      setupUploadedPaper();

    const result = await initializeSource({
      ...uploadedSource,
      processingRequestId: "request-1",
      metadata: { url: SOURCE_URL, source_urls: [SOURCE_URL], user_id: "x" },
    });

    const id = result.contentEntityId;
    const canonicalPath = `${id}/${id}.pdf`;
    expect(result).toMatchObject({
      fingerprint: FINGERPRINT,
      isNew: true,
      jobId: "job-1",
      sourceStoragePath: canonicalPath,
    });
    expect(result.entity).toMatchObject({
      id,
      type: "pdf",
      external_id: FINGERPRINT,
      status: "indexing-started",
      page_count: 12,
      source_urls: [SOURCE_URL],
      canonical_fingerprint: FINGERPRINT,
      pdf_source_fingerprint: FINGERPRINT,
    });
    expect(result.entity.user_id).toBeUndefined();
    expect(storage.object("pdf-assets", canonicalPath)).toEqual(paperBytes);
    expect(storage.object("pdf-assets", PENDING_PATH)).toBeUndefined();
    expect(
      [...storage.objects.keys()].filter((key) => key.startsWith("images/")),
    ).toHaveLength(1);
    expect(storage.jobs.get("job-1")).toMatchObject({
      content_entity_id: id,
      user_id: "user-1",
      status: "running",
      total_pages: 12,
      model: "qwen/qwen3.5-flash-02-23",
      include_extracted_images: true,
      source_storage_path: canonicalPath,
      options: {
        source_url: null,
        source_file_name: `${id}.pdf`,
        canonical_content_entity_id: id,
        processing_request_id: "request-1",
      },
    });
    expect(storage.pageJobs.map((row) => row.page_number)).toEqual(
      Array.from({ length: 12 }, (_unused, index) => index + 1),
    );
    expect(documents).toEqual({ opened: 1, destroyed: 1 });
    expect(startedJobs).toEqual(["job-1"]);
  });

  it("keeps the new entity when the cover cannot be saved", async () => {
    const { initializeSource, storage, logger } = setupUploadedPaper();
    storage.failNext(
      "uploadObject",
      new Error("cover bucket is full"),
      (input) => (input as { bucket: string }).bucket === "images",
    );

    const result = await initializeSource(uploadedSource);

    expect(result.isNew).toBe(true);
    expect(logger.entries).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "[pdf-ingestion-runner] PDF cover image generation failed",
      }),
    );
  });

  it("copies the source when it cannot be moved, and keeps the pending path when both fail", async () => {
    const copied = setupUploadedPaper();
    copied.storage.failNext("moveObject", new Error("move refused"));
    const copy = await copied.initializeSource(uploadedSource);
    expect(
      copied.storage.object("pdf-assets", copy.sourceStoragePath!),
    ).toEqual(paperBytes);
    expect(copied.storage.object("pdf-assets", PENDING_PATH)).toBeUndefined();

    const kept = setupUploadedPaper();
    kept.storage.failNext("moveObject", new Error("move refused"));
    kept.storage.failNext(
      "uploadObject",
      new Error("upload refused"),
      (input) => (input as { bucket: string }).bucket === "pdf-assets",
    );
    const result = await kept.initializeSource(uploadedSource);
    expect(result.sourceStoragePath).toBe(PENDING_PATH);
    expect(kept.storage.jobs.get("job-1")?.source_storage_path).toBe(
      PENDING_PATH,
    );
  });

  it("downloads a PDF from its URL and records the URL", async () => {
    const { initializeSource, storage, sourceResponses } =
      setupPdfIngestionTest();
    sourceResponses.set(SOURCE_URL, {
      status: 200,
      contentType: "application/pdf",
      bytes: paperBytes,
    });

    const result = await initializeSource({
      userId: " user-1 ",
      sourceUrl: SOURCE_URL,
    });

    expect(result.entity.source_urls).toEqual([SOURCE_URL]);
    expect(storage.object("pdf-assets", result.sourceStoragePath!)).toEqual(
      paperBytes,
    );
    expect(storage.jobs.get("job-1")).toMatchObject({
      user_id: "user-1",
      options: { source_url: SOURCE_URL },
    });
  });

  it("refuses a source that is missing, unreachable, empty or not a PDF", async () => {
    const { initializeSource, storage, sourceResponses } =
      setupPdfIngestionTest();
    const html = new TextEncoder().encode("<html></html>");
    const pageUrl = "https://arxiv.org/abs/2406.00693v2";
    const emptyUrl = "https://arxiv.org/empty";
    const missingUrl = "https://arxiv.org/missing";
    sourceResponses.set(pageUrl, {
      status: 200,
      contentType: "text/html",
      bytes: html,
    });
    sourceResponses.set(emptyUrl, { status: 200, bytes: new Uint8Array() });
    sourceResponses.set(missingUrl, { status: 404, bytes: html });
    storage.objects.set("pdf-assets/pending/page.html", html);
    storage.objects.set("pdf-assets/pending/empty.pdf", new Uint8Array());

    const userId = "user-1";
    const fromUrl = (sourceUrl: string) =>
      initializeSource({ userId, sourceUrl });
    const fromStorage = (storagePath: string) =>
      initializeSource({ userId, sourceStorage: { storagePath } });

    await expect(initializeSource({ userId: " " })).rejects.toThrow(
      "PDF initialization requires a userId",
    );
    await expect(initializeSource({ userId })).rejects.toThrow(
      "PDF initialization requires a storage source or HTTP(S) URL",
    );
    await expect(fromUrl("ftp://arxiv.org/paper.pdf")).rejects.toThrow(
      "PDF initialization requires a storage source or HTTP(S) URL",
    );
    await expect(fromUrl(missingUrl)).rejects.toThrow(
      "PDF source fetch failed with status 404",
    );
    await expect(fromUrl(emptyUrl)).rejects.toThrow(
      "PDF source fetch returned an empty body",
    );
    await expect(fromUrl(pageUrl)).rejects.toThrow(
      "PDF source fetch did not return a PDF response",
    );
    await expect(fromStorage("pending/page.html")).rejects.toThrow(
      "Downloaded PDF source is not a PDF",
    );
    await expect(fromStorage("pending/empty.pdf")).rejects.toThrow(
      "Downloaded PDF source bytes are empty",
    );
    await expect(fromStorage("pending/none.pdf")).rejects.toThrow(
      "Object not found",
    );
    expect(storage.entities.size).toBe(0);
  });

  it("refuses a PDF with more pages than the credits pay for and removes the upload", async () => {
    const { initializeSource, storage, documents } = setupUploadedPaper();

    await expect(
      initializeSource({ ...uploadedSource, maxBillablePages: 11 }),
    ).rejects.toMatchObject({
      name: "PdfInsufficientCreditsError",
      errorCode: "SAVE_CONTENT_INSUFFICIENT_CREDITS",
    });

    expect(storage.objects.size).toBe(0);
    expect(storage.entities.size).toBe(0);
    expect(documents).toEqual({ opened: 1, destroyed: 1 });
  });

  it("returns an indexed PDF without new work and removes the duplicate upload", async () => {
    const { initializeSource, storage } = setupUploadedPaper();
    storage.addEntity({
      id: "existing-paper",
      external_id: FINGERPRINT,
      lifecycle_status: "indexing-done",
      metadata: { title: "2406.00693v2" },
    });

    const result = await initializeSource(uploadedSource);

    expect(result).toMatchObject({
      contentEntityId: "existing-paper",
      isNew: false,
      entity: { title: "2406.00693v2", status: "indexing-done" },
    });
    expect(result.jobId).toBeUndefined();
    expect(storage.objects.size).toBe(0);
    expect(storage.jobs.size).toBe(0);
  });

  it("starts a job for a known PDF that was never indexed, but not a second one", async () => {
    const { initializeSource, storage, startedJobs } = setupUploadedPaper();
    storage.addEntity({ id: "existing-paper", external_id: FINGERPRINT });

    const restarted = await initializeSource(uploadedSource);
    expect(restarted).toMatchObject({
      contentEntityId: "existing-paper",
      isNew: false,
      jobId: "job-1",
      sourceStoragePath: "existing-paper/existing-paper.pdf",
    });

    storage.objects.set(`pdf-assets/${PENDING_PATH}`, paperBytes);
    const joined = await initializeSource(uploadedSource);
    expect(joined.jobId).toBeUndefined();
    expect(storage.jobs.size).toBe(1);
    // The job can be left over from a stopped worker, so it starts again.
    expect(startedJobs).toEqual(["job-1", "job-1"]);
  });

  it("starts a failed PDF again with only the pages that have no text", async () => {
    const { initializeSource, storage, startedJobs } = setupUploadedPaper();
    storage.addEntity({
      id: "existing-paper",
      external_id: FINGERPRINT,
      lifecycle_status: "failed",
      metadata: { ingestion_error: "The model is gone" },
    });
    for (let page = 1; page <= 11; page += 1) {
      storage.pages.set(
        `existing-paper:${page}`,
        recordedChat("page", page).content,
      );
    }

    const result = await initializeSource(uploadedSource);

    expect(result.entity.status).toBe("indexing-started");
    expect(storage.entities.get("existing-paper")?.metadata).toMatchObject({
      ingestion_error: null,
    });
    expect(
      storage.pageJobs
        .filter(({ status }) => status === "pending")
        .map(({ page_number }) => page_number),
    ).toEqual([12]);
    expect(startedJobs).toEqual(["job-1"]);
  });

  it("returns the entity of a concurrent save that inserted the same PDF first", async () => {
    const { initializeSource, storage } = setupUploadedPaper();
    storage.failNext(
      "insertContentEntity",
      Object.assign(new Error("duplicate key value"), { code: "23505" }),
      () => {
        storage.addEntity({ id: "raced-paper", external_id: FINGERPRINT });
        return true;
      },
    );

    await expect(initializeSource(uploadedSource)).resolves.toMatchObject({
      contentEntityId: "raced-paper",
      isNew: false,
    });
    expect(storage.jobs.size).toBe(0);
  });

  it("rejects when the new job cannot be initialized", async () => {
    const { initializeSource, storage, documents } = setupUploadedPaper();
    storage.failNext("seedPageJobs", new Error("page jobs are unavailable"));

    await expect(initializeSource(uploadedSource)).rejects.toThrow(
      "page jobs are unavailable",
    );
    expect(storage.jobs.get("job-1")).toMatchObject({
      status: "failed",
      error_message: "page jobs are unavailable",
    });
    expect(documents).toEqual({ opened: 1, destroyed: 1 });
  });

  describe("after an earlier run that failed", () => {
    const save = { ...uploadedSource, processingRequestId: "request-1" };

    it.each([
      ["the entity", "insertContentEntity"],
      ["the page jobs", "seedPageJobs"],
    ] as const)("completes a save that lost %s", async (_part, method) => {
      const { initializeSource, storage, startedJobs } = setupUploadedPaper();
      storage.failNext(method, new Error("fetch failed"));
      await expect(initializeSource(save)).rejects.toThrow("fetch failed");

      const result = await initializeSource(save);

      const path = `${result.contentEntityId}/${result.contentEntityId}.pdf`;
      expect(result.sourceStoragePath).toBe(path);
      expect(storage.object("pdf-assets", path)).toEqual(paperBytes);
      expect(startedJobs).toEqual([result.jobId]);
      expect(storage.jobs.get(result.jobId!)).toMatchObject({
        status: "running",
        total_pages: 12,
      });
    });

    it("keeps the source of the job that still runs", async () => {
      const { initializeSource, storage, startedJobs } = setupUploadedPaper();
      const first = await initializeSource(save);

      // The answer of the first run was lost, so the save starts again.
      await initializeSource(save);

      expect(storage.object("pdf-assets", first.sourceStoragePath!)).toEqual(
        paperBytes,
      );
      expect(startedJobs).toEqual([first.jobId, first.jobId]);
    });
  });
});

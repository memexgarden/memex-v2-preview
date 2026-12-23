import { describe, expect, it } from "vitest";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
  paperRecording,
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
    const { logic, storage, documents } = setupUploadedPaper();

    const result = await logic.initializeSource({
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
  });

  it("keeps the new entity when the cover cannot be saved", async () => {
    const { logic, storage, logger } = setupUploadedPaper();
    storage.failNext(
      "uploadObject",
      new Error("cover bucket is full"),
      (input) => (input as { bucket: string }).bucket === "images",
    );

    const result = await logic.initializeSource(uploadedSource);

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
    const copy = await copied.logic.initializeSource(uploadedSource);
    expect(
      copied.storage.object("pdf-assets", copy.sourceStoragePath!),
    ).toEqual(paperBytes);
    expect(copied.storage.object("pdf-assets", PENDING_PATH)).toBeUndefined();

    const kept = setupUploadedPaper();
    kept.storage.failNext("moveObject", new Error("move refused"));
    kept.storage.failNext("uploadObject", new Error("upload refused"));
    const result = await kept.logic.initializeSource(uploadedSource);
    expect(result.sourceStoragePath).toBe(PENDING_PATH);
    expect(kept.storage.jobs.get("job-1")?.source_storage_path).toBe(
      PENDING_PATH,
    );
  });

  it("downloads a PDF from its URL and records the URL", async () => {
    const { logic, storage, sourceResponses } = setupPdfIngestionTest();
    sourceResponses.set(SOURCE_URL, {
      status: 200,
      contentType: "application/pdf",
      bytes: paperBytes,
    });

    const result = await logic.initializeSource({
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
    const { logic, storage, sourceResponses } = setupPdfIngestionTest();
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
      logic.initializeSource({ userId, sourceUrl });
    const fromStorage = (storagePath: string) =>
      logic.initializeSource({ userId, sourceStorage: { storagePath } });

    await expect(logic.initializeSource({ userId: " " })).rejects.toThrow(
      "PDF initialization requires a userId",
    );
    await expect(logic.initializeSource({ userId })).rejects.toThrow(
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
    const { logic, storage, documents } = setupUploadedPaper();

    await expect(
      logic.initializeSource({ ...uploadedSource, maxBillablePages: 11 }),
    ).rejects.toMatchObject({
      name: "PdfInsufficientCreditsError",
      errorCode: "SAVE_CONTENT_INSUFFICIENT_CREDITS",
    });

    expect(storage.objects.size).toBe(0);
    expect(storage.entities.size).toBe(0);
    expect(documents).toEqual({ opened: 1, destroyed: 1 });
  });

  it("returns an indexed PDF without new work and removes the duplicate upload", async () => {
    const { logic, storage } = setupUploadedPaper();
    storage.addEntity({
      id: "existing-paper",
      external_id: FINGERPRINT,
      lifecycle_status: "indexing-done",
      metadata: { title: "2406.00693v2" },
    });

    const result = await logic.initializeSource(uploadedSource);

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
    const { logic, storage } = setupUploadedPaper();
    storage.addEntity({ id: "existing-paper", external_id: FINGERPRINT });

    const restarted = await logic.initializeSource(uploadedSource);
    expect(restarted).toMatchObject({
      contentEntityId: "existing-paper",
      isNew: false,
      jobId: "job-1",
      sourceStoragePath: "existing-paper/existing-paper.pdf",
    });

    storage.objects.set(`pdf-assets/${PENDING_PATH}`, paperBytes);
    const joined = await logic.initializeSource(uploadedSource);
    expect(joined.jobId).toBeUndefined();
    expect(storage.jobs.size).toBe(1);
  });

  it("returns the entity of a concurrent save that inserted the same PDF first", async () => {
    const { logic, storage } = setupUploadedPaper();
    storage.failNext(
      "insertContentEntity",
      Object.assign(new Error("duplicate key value"), { code: "23505" }),
      () => {
        storage.addEntity({ id: "raced-paper", external_id: FINGERPRINT });
        return true;
      },
    );

    await expect(logic.initializeSource(uploadedSource)).resolves.toMatchObject(
      { contentEntityId: "raced-paper", isNew: false },
    );
    expect(storage.jobs.size).toBe(0);
  });

  it("rejects when the new job cannot be initialized", async () => {
    const { logic, storage, documents } = setupUploadedPaper();
    storage.failNext("seedPageJobs", new Error("page jobs are unavailable"));

    await expect(logic.initializeSource(uploadedSource)).rejects.toThrow(
      "page jobs are unavailable",
    );
    expect(storage.jobs.get("job-1")).toMatchObject({
      status: "failed",
      error_message: "page jobs are unavailable",
    });
    expect(documents).toEqual({ opened: 1, destroyed: 1 });
  });
});

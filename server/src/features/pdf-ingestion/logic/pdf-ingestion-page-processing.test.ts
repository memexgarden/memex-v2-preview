import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
  paperRecording,
  promptOf,
  recordedChat,
  runnerConfig,
} from "../utils/test-pdf-ingestion-deps";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";
import type { PdfClaimedPageRow } from "../types";

function setupPdfIngestionTest() {
  const logger = createLogRecorder();
  const test = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  return { ...test, logic: new PdfIngestionLogic(test.deps) };
}

const batch = {
  pageStaleInterval: "20 minutes",
  pageJobMaxAttempts: 5,
  pageClaimBatchSize: 40,
};
const { expected } = paperRecording;
const recordedPaper = expected.contentEntities.find(
  (entity) => entity.type === "pdf",
)!;
const recordedImages = expected.contentEntities.filter(
  (entity) => entity.type === "selector",
);

async function setupInitializedPaper() {
  const test = setupPdfIngestionTest();
  test.storage.objects.set("pdf-assets/pending/paper.pdf", paperBytes);
  const { contentEntityId, jobId } = await test.logic.initializeSource({
    userId: "user-1",
    sourceStorage: { storagePath: "pending/paper.pdf" },
  });
  return { ...test, contentEntityId, jobId: jobId! };
}

function completeFirstPages(
  test: Awaited<ReturnType<typeof setupInitializedPaper>>,
  count: number,
) {
  for (const row of test.storage.pageJobs.slice(0, count)) {
    row.status = "completed";
    test.storage.pages.set(
      `${test.contentEntityId}:${row.page_number}`,
      recordedChat("page", row.page_number).content,
    );
  }
}

describe("PDF page processing", () => {
  // The recorded metadata response has loose LaTeX backslashes, as in \sqrt.
  it("transcribes the recorded paper and completes its job", async () => {
    const test = await setupInitializedPaper();
    const { logic, storage, contentEntityId, jobId } = test;
    storage.autoTaggingRequests.push({ id: "request-1", user_id: "user-1" });

    const result = await logic.createRunner(runnerConfig).run({ jobId });

    expect(result).toMatchObject({
      mode: "single",
      jobId,
      result: { status: "noop", message: "Job already initialized" },
      pageResult: {
        claimedCount: 12,
        completedCount: 12,
        retriedOrFailedCount: 0,
        finalizedCount: 1,
      },
    });
    const pageHashes = expected.documentPages.map(({ page_number }) => ({
      page_number,
      text_sha256: createHash("sha256")
        .update(storage.page(contentEntityId, page_number)!)
        .digest("hex"),
    }));
    expect(pageHashes).toEqual(
      expected.documentPages.map(({ page_number, text_sha256 }) => ({
        page_number,
        text_sha256,
      })),
    );
    const [recordedJob] = expected.ingestionJobs;
    expect(storage.jobs.get(jobId)).toMatchObject({
      status: "completed",
      total_pages: recordedJob.total_pages,
      processed_pages: recordedJob.processed_pages,
      usage: recordedJob.usage,
      error_message: null,
    });
    const { title, authors, abstract, abstract_source, published_at } =
      recordedPaper.metadata;
    expect(storage.entities.get(contentEntityId)).toMatchObject({
      lifecycle_status: "indexing-done",
      metadata: {
        title,
        authors,
        abstract,
        abstract_source,
        published_at,
        ingestion_error: null,
        pdf_llm_metadata: { extracted_from_pages: [1, 2] },
        pdf_title_candidates: {
          chosen: title,
          chosen_source: "llm_first_pages",
        },
      },
    });
    expect(test.indexDispatches).toEqual([contentEntityId]);
    expect(test.autoTagDispatches).toEqual([
      {
        contentEntityId,
        userId: "user-1",
        processingRequestId: "request-1",
      },
    ]);
    expect(test.documents.destroyed).toBe(test.documents.opened);
  });

  it("saves the images of a page as selectors and shows them to the model", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 9);

    await test.logic.processPdfIngestionPageBatch({
      ...batch,
      pageClaimBatchSize: 1,
    });

    const [recordedImage] = recordedImages
      .filter(({ metadata }) => metadata.page_number === 10)
      .toSorted((left, right) =>
        left.external_id.localeCompare(right.external_id),
      );
    const images = test.savedEntities.map(
      (payload) => (payload as { data: Record<string, unknown> }).data,
    );
    expect(images[0]).toMatchObject({
      type: "selector",
      selector_type: "image",
      target_id: test.contentEntityId,
      external_id: `${test.contentEntityId}:10:1`,
      width: recordedImage.metadata.width,
      height: recordedImage.metadata.height,
      position: recordedImage.metadata.position,
      unpdf_image_key: recordedImage.metadata.unpdf_image_key,
    });
    for (const { id, width, height, byte_length } of images) {
      const png = test.storage.object(
        "pdf-assets",
        `${test.contentEntityId}/images/${String(id)}`,
      )!;
      expect(png.byteLength).toBe(byte_length);
      const header = new DataView(png.buffer, png.byteOffset + 16, 8);
      expect([header.getUint32(0), header.getUint32(4)]).toEqual([
        width,
        height,
      ]);
    }
    const [request] = test.chatRequests;
    expect(request).toMatchObject({
      model: {
        primary: "qwen/qwen3.5-flash-02-23",
        fallback: "qwen/qwen3.6-35b-a3b",
      },
      reasoning: false,
      headers: { "X-Title": "Memex" },
      billingContext: {
        billingScope: "content_entity_processing",
        processingJobId: test.jobId,
      },
    });
    expect(promptOf(request)).toContain(`[ImageRef:${String(images[0].id)}]`);
    expect(request.messages[0].content).toHaveLength(2 + 2 * images.length);
  });

  it("retries a page after a model error and keeps the job running", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 11);
    const respond = test.chat.respond;
    test.chat.respond = async (request) => {
      if (!promptOf(request).includes("Page number: 12.")) {
        return respond(request);
      }
      throw Object.assign(new Error("Provider returned error"), {
        name: "OpenRouterApiError",
        status: 502,
        body: '{ "error": "bad gateway" }',
      });
    };

    const startedAt = Date.now();
    const result = await test.logic.processPdfIngestionPageBatch(batch);

    expect(result).toMatchObject({
      completedCount: 0,
      retriedOrFailedCount: 1,
    });
    const page = test.storage.pageJobs[11];
    expect(page).toMatchObject({
      status: "pending",
      attempts: 1,
      last_error:
        'OpenRouter API error status=502: Provider returned error body={"error":"bad gateway"}',
      finished_at: null,
    });
    const delay = Date.parse(page.next_retry_at!) - startedAt;
    expect(delay).toBeGreaterThanOrEqual(30_000);
    expect(delay).toBeLessThan(60_000);
    expect(test.storage.jobs.get(test.jobId)).toMatchObject({
      status: "running",
      processed_pages: 11,
    });
    expect(test.indexDispatches).toEqual([test.contentEntityId]);
    expect(test.documents.destroyed).toBe(test.documents.opened);
  });

  it("fails the job when a page has no attempts left", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 11);
    Object.assign(test.storage.pageJobs[11], { attempts: 4 });
    test.chat.respond = async () => {
      throw new Error("The model is gone");
    };

    await test.logic.processPdfIngestionPageBatch(batch);

    expect(test.storage.pageJobs[11]).toMatchObject({
      status: "failed",
      attempts: 5,
      next_retry_at: null,
      finished_at: expect.any(String),
    });
    expect(test.storage.jobs.get(test.jobId)).toMatchObject({
      status: "failed",
      error_message: "The model is gone",
      processed_pages: 11,
    });
    expect(test.storage.entities.get(test.contentEntityId)).toMatchObject({
      lifecycle_status: "failed",
      metadata: { ingestion_error: "The model is gone" },
    });
  });

  it("closes each document before it reports a lost page outcome", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 11);
    const lost = new Error("outcome write lost");
    test.storage.failNext("applyPageJobOutcomes", lost);
    test.storage.failNext("applyPageJobOutcomes", lost);

    await expect(test.logic.processPdfIngestionPageBatch(batch)).rejects.toBe(
      lost,
    );
    expect(test.documents.destroyed).toBe(test.documents.opened);
    expect(test.storage.jobs.get(test.jobId)?.status).toBe("running");
  });

  it("does nothing without claimable pages", async () => {
    const { logic, documents } = setupPdfIngestionTest();
    await expect(logic.processPdfIngestionPageBatch(batch)).resolves.toEqual({
      claimedCount: 0,
      completedCount: 0,
      retriedOrFailedCount: 0,
      finalizedCount: 0,
    });
    expect(documents.opened).toBe(0);
  });
});

describe("PDF job finalization", () => {
  it("completes the job and records the error when the metadata response is no JSON", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 12);
    test.chat.respond = async () => recordedChat("page", 1);

    await expect(
      test.logic.finalizePdfIngestionJob({ jobId: test.jobId }),
    ).resolves.toEqual({ success: true, status: "completed" });

    expect(test.storage.entities.get(test.contentEntityId)).toMatchObject({
      lifecycle_status: "indexing-done",
      metadata: {
        pdf_metadata_extraction_error:
          "PDF metadata extraction returned invalid JSON",
      },
    });
  });

  it("reads metadata from a fenced response", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 12);
    const recorded = recordedChat("metadata");
    test.chat.respond = async () => ({
      ...recorded,
      content: `Here is the metadata:\n\`\`\`json\n${recorded.content}\n\`\`\``,
    });

    await test.logic.finalizePdfIngestionJob({ jobId: test.jobId });

    expect(
      test.storage.entities.get(test.contentEntityId)?.metadata,
    ).toMatchObject({ title: recordedPaper.metadata.title });
  });

  it("does not extract metadata twice", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 2);
    await test.logic.finalizePdfIngestionJob({ jobId: test.jobId });
    await test.logic.finalizePdfIngestionJob({ jobId: test.jobId });
    expect(test.chatRequests).toHaveLength(1);
    expect(promptOf(test.chatRequests[0])).toContain(
      `Page 1:\n${recordedChat("page", 1).content.replace(/\s+/g, " ").trim()}`,
    );
  });

  it("logs a failed dispatch and still completes", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 12);
    test.storage.autoTaggingRequests.push({ id: "r-1", user_id: "user-1" });
    const refuse = async () => {
      throw new Error("dispatch refused");
    };

    await expect(
      test.logic.finalizePdfIngestionJob({
        jobId: test.jobId,
        triggerIndexContent: refuse,
        triggerAutoTagContent: refuse,
      }),
    ).resolves.toMatchObject({ status: "completed" });
    expect(
      test.logger.entries
        .filter(({ level }) => level === "error")
        .map(({ message }) => message),
    ).toEqual([
      "[pdf-ingestion-runner] Index-content dispatch threw",
      "[pdf-ingestion-runner] Auto-tag-content dispatch threw",
    ]);
  });

  it.each(["completed", "failed", "cancelled"])(
    "leaves a %s job alone",
    async (status) => {
      const { logic, storage } = setupPdfIngestionTest();
      storage.addJob({ id: "job-1", content_entity_id: "paper", status });
      await expect(
        logic.finalizePdfIngestionJob({ jobId: "job-1" }),
      ).resolves.toMatchObject({ success: true, status });
    },
  );
});

describe("PDF page lanes", () => {
  const usage = recordedChat("page", 1).usage;

  it.each([
    [12, "single-lane", [12], [12]],
    [30, "split-lanes", [15, 15], [15, 15]],
    [80, "cached-split-lanes", [40, 40], [20, 20]],
    [210, "chunked-lanes", [40, 40], [20, 20]],
  ])(
    "claims each of %i pages once",
    async (totalPages, strategy, laneClaims, laneConcurrency) => {
      const { logic, logger } = setupPdfIngestionTest();
      let nextPage = 1;
      let running = 0;
      let mostRunning = 0;
      const processed: number[] = [];
      const failed: string[] = [];

      const result = await logic.processPdfPagesWithLaneScheduler({
        totalPages,
        pageJobMaxAttempts: 5,
        claimPageJobs: async ({ limit }) => {
          const rows: PdfClaimedPageRow[] = [];
          while (rows.length < limit && nextPage <= totalPages) {
            rows.push({
              page_job_id: `page-${nextPage}`,
              page_number: nextPage,
            } as PdfClaimedPageRow);
            nextPage += 1;
          }
          return rows;
        },
        processPageJob: async ({ page_number }) => {
          running += 1;
          mostRunning = Math.max(mostRunning, running);
          await Promise.resolve();
          running -= 1;
          processed.push(page_number);
          if (page_number === 3) throw new Error("page 3 is damaged");
          return usage;
        },
        applyPageOutcomes: async ({ failedUpdates }) => {
          failed.push(...failedUpdates.map(({ last_error }) => last_error));
        },
      });

      expect(processed.toSorted((left, right) => left - right)).toEqual(
        Array.from({ length: totalPages }, (_unused, index) => index + 1),
      );
      expect(result).toMatchObject({
        claimedCount: totalPages,
        completedCount: totalPages - 1,
        retriedOrFailedCount: 1,
      });
      expect(failed).toEqual(["page 3 is damaged"]);
      expect(mostRunning).toBeLessThanOrEqual(40);
      expect(logger.entries[0].fields).toMatchObject({
        strategy,
        laneClaims,
        laneConcurrency,
      });
    },
  );
});

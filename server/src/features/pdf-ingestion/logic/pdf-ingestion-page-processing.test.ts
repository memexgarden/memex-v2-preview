import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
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

function setupPdfIngestionTest() {
  const logger = createLogRecorder();
  const test = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  return { ...test, logic: new PdfIngestionLogic(test.deps) };
}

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
  const { contentEntityId, jobId } = await runBoundaryEffect(
    test.logic.initializePdfSource({
      payload: {
        userId: "user-1",
        sourceStorage: { storagePath: "pending/paper.pdf" },
        processingRequestId: "request-1",
      },
      startIngestion: () => {},
    }),
  );
  const runner = test.logic.createRunner(runnerConfig);
  const run = () =>
    runBoundaryEffect(runner.run({ jobId: jobId!, recovery: false }));
  return { ...test, contentEntityId, jobId: jobId!, run };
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

/** Ends the waits between attempts at once. */
async function withoutWaits<T>(work: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const progress = { settled: false };
  const result = work().finally(() => {
    progress.settled = true;
  });
  result.catch(() => {});
  while (!progress.settled) {
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(1_000);
  }
  return result;
}

const waitingRequest = {
  id: "request-1",
  user_id: "user-1",
  overall_status: "running",
  auto_tagging_status: "pending",
};

afterEach(() => {
  vi.useRealTimers();
});

describe("PDF page processing", () => {
  // The recorded metadata response has loose LaTeX backslashes, as in \sqrt.
  it("transcribes the recorded paper and completes its job", async () => {
    const test = await setupInitializedPaper();
    const { storage, contentEntityId, jobId } = test;
    storage.requests.push(waitingRequest);

    const result = await test.run();

    expect(result).toEqual({ jobId, status: "completed" });
    expect(test.ownedKeys).toEqual([
      `pdf-ingestion:${jobId}`,
      "content-processing:request-1",
    ]);
    expect(test.failedRequests).toEqual([]);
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
    completeFirstPages(test, 12);
    test.storage.pageJobs[9].status = "pending";
    test.storage.pages.delete(`${test.contentEntityId}:10`);

    await test.run();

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

  it("reads a page again after a model error, and no other page", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 11);
    const respond = test.chat.respond;
    let refusals = 2;
    const errors: Array<string | null> = [];
    test.chat.respond = async (request) => {
      if (!promptOf(request).includes("Page number: 12.") || refusals === 0) {
        return respond(request);
      }
      refusals -= 1;
      errors.push(test.storage.pageJobs[11].last_error);
      throw Object.assign(new Error("Provider returned error"), {
        name: "OpenRouterApiError",
        status: 502,
        body: '{ "error": "bad gateway" }',
      });
    };

    const result = await withoutWaits(test.run);

    expect(result.status).toBe("completed");
    expect(test.storage.pageJobs[11]).toMatchObject({
      status: "completed",
      attempts: 2,
    });
    expect(errors[1]).toBe(
      'OpenRouter API error status=502: Provider returned error body={"error":"bad gateway"}',
    );
    expect(
      test.chatRequests.filter((request) =>
        promptOf(request).includes("Page number:"),
      ),
    ).toHaveLength(3);
    expect(test.documents.destroyed).toBe(test.documents.opened);
  });

  it("fails the job, the PDF and its saves when a page has no attempts left", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 11);
    test.storage.requests.push(waitingRequest);
    test.chat.respond = async () => {
      throw new Error("The model is gone");
    };

    await expect(withoutWaits(test.run)).resolves.toMatchObject({
      status: "failed",
      message: "The model is gone",
    });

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
    expect(test.failedRequests).toEqual([
      {
        requestId: "request-1",
        stage: "indexing",
        message: "The model is gone",
      },
    ]);
  });

  it("does not read a page again that stopped the worker at each attempt", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 11);
    Object.assign(test.storage.pageJobs[11], {
      status: "running",
      attempts: 4,
    });

    await expect(test.run()).resolves.toMatchObject({
      status: "failed",
      message: "The worker stopped while it read this PDF page",
    });
    expect(
      test.chatRequests.filter((request) =>
        promptOf(request).includes("Page number:"),
      ),
    ).toEqual([]);
  });

  it("gives its pages back without an attempt when the worker stops", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 10);
    const controller = new AbortController();
    test.chat.respond = async () => {
      controller.abort();
      return new Promise(() => {});
    };
    const runner = test.logic.createRunner(runnerConfig);

    await expect(
      runBoundaryEffect(runner.run({ jobId: test.jobId, recovery: false }), {
        signal: controller.signal,
      }),
    ).rejects.toThrow("Request cancelled");

    expect(
      test.storage.pageJobs
        .slice(10)
        .map(({ status, attempts }) => [status, attempts]),
    ).toEqual([
      ["pending", 0],
      ["pending", 0],
    ]);
    expect(test.storage.jobs.get(test.jobId)?.status).toBe("running");
    expect(test.failedRequests).toEqual([]);
  });

  it("closes each document before it reports a lost page outcome", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 11);
    const lost = new Error("outcome write lost");
    for (let write = 0; write < 3; write += 1) {
      test.storage.failNext("applyPageJobOutcomes", lost);
    }

    await expect(withoutWaits(test.run)).resolves.toMatchObject({
      status: "failed",
      message: "outcome write lost",
    });
    expect(test.documents.destroyed).toBe(test.documents.opened);
    expect(test.storage.jobs.get(test.jobId)?.status).toBe("failed");
  });

  it("lets a small PDF finish while a large one is read", async () => {
    const test = await setupInitializedPaper();
    test.storage.addEntity({ id: "small-paper" });
    const small = test.storage.addJob({
      id: "small-job",
      content_entity_id: "small-paper",
      status: "running",
      total_pages: 12,
    });
    test.storage.objects.set(
      `pdf-assets/${small.source_storage_path}`,
      paperBytes,
    );
    for (let page = 1; page <= 10; page += 1) {
      test.storage.pages.set(
        `small-paper:${page}`,
        recordedChat("page", page).content,
      );
    }
    const runner = test.logic.createRunner({
      ...runnerConfig,
      pageClaimBatchSize: 2,
    });
    const finished: string[] = [];
    const run = async (jobId: string) => {
      await runBoundaryEffect(runner.run({ jobId, recovery: false }));
      finished.push(jobId);
    };

    await Promise.all([run(test.jobId), run("small-job")]);

    expect(finished).toEqual(["small-job", test.jobId]);
  });
});

describe("PDF job finalization", () => {
  it("completes the job and records the error when the metadata response is no JSON", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 12);
    test.chat.respond = async () => recordedChat("page", 1);

    await expect(test.run()).resolves.toMatchObject({ status: "completed" });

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

    await runBoundaryEffect(
      test.logic.recordPdfIngestionProgress({ jobId: test.jobId }),
    );

    expect(
      test.storage.entities.get(test.contentEntityId)?.metadata,
    ).toMatchObject({ title: recordedPaper.metadata.title });
  });

  it("does not extract metadata twice", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 2);
    await runBoundaryEffect(
      test.logic.recordPdfIngestionProgress({ jobId: test.jobId }),
    );
    await runBoundaryEffect(
      test.logic.recordPdfIngestionProgress({ jobId: test.jobId }),
    );
    expect(test.chatRequests).toHaveLength(1);
    expect(promptOf(test.chatRequests[0])).toContain(
      `Page 1:\n${recordedChat("page", 1).content.replace(/\s+/g, " ").trim()}`,
    );
  });

  it("fails the PDF and its saves when the indexing fails for good", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 12);
    test.storage.requests.push(waitingRequest);
    test.dispatchFailure.index = new Error("index refused");

    await expect(withoutWaits(test.run)).resolves.toMatchObject({
      status: "failed",
      message: "index refused",
    });

    expect(test.indexDispatches).toHaveLength(3);
    expect(test.storage.jobs.get(test.jobId)?.status).toBe("failed");
    expect(test.storage.entities.get(test.contentEntityId)).toMatchObject({
      lifecycle_status: "failed",
      metadata: { ingestion_error: "index refused" },
    });
    expect(test.failedRequests).toEqual([
      { requestId: "request-1", stage: "indexing", message: "index refused" },
    ]);
  });

  it("fails only the save when its auto-tagging fails for good", async () => {
    const test = await setupInitializedPaper();
    completeFirstPages(test, 12);
    test.storage.requests.push(waitingRequest);
    test.dispatchFailure.autoTag = new Error("tagging refused");

    await expect(withoutWaits(test.run)).resolves.toMatchObject({
      status: "completed",
    });

    expect(test.autoTagDispatches).toHaveLength(3);
    expect(test.failedRequests).toEqual([
      {
        requestId: "request-1",
        stage: "auto_tagging",
        message: "tagging refused",
      },
    ]);
  });

  it.each(["completed", "failed", "cancelled"])(
    "leaves a %s job alone",
    async (status) => {
      const test = setupPdfIngestionTest();
      test.storage.addJob({ id: "job-1", content_entity_id: "paper", status });
      const runner = test.logic.createRunner(runnerConfig);

      await expect(
        runBoundaryEffect(runner.run({ jobId: "job-1", recovery: false })),
      ).resolves.toMatchObject({ status: "noop" });
      expect(test.storage.jobs.get("job-1")?.status).toBe(status);
      expect(test.indexDispatches).toEqual([]);
    },
  );
});

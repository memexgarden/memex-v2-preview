import { randomUUID } from "node:crypto";
import path from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createStopPoint, describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { attempt } from "../../core/utils/attempt";
import { PdfDocumentRendererService } from "../services/pdf-document-renderer-service";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { PdfIngestionStorage } from "../storage/pdf-ingestion-storage";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import { addPdfUsage } from "../utils/pdf-llm-usage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
  paperRecording,
  promptOf,
  recordedChat,
  runnerConfig,
} from "../utils/test-pdf-ingestion-deps";
import {
  DEFAULT_PDF_VISION_MODEL,
  DEFAULT_PDF_VISION_PROMPT,
} from "../utils/pdf-vision-model";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";

const PAGE_COUNT = 12;
const usageOf = (...chats: Array<ReturnType<typeof recordedChat>>) =>
  chats.reduce((sum, { usage }) => addPdfUsage(sum, usage), addPdfUsage());

/** Never answers. A stop ends it through its signal. */
const waitForStop = (signal?: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason));
  });

/**
 * A job for the recorded paper on the test stack, of which the first pages are
 * read. The database, the object storage and the Storage class are real. The
 * model answers with the recorded responses.
 */
async function queueRecordedPaper(params: {
  readPages: number;
  opened: boolean;
  /** Loses the first request that contains this text. */
  lostRequest?: string;
  /** Loses this request and all later ones, until `restart`. */
  lastRequest?: string;
  hasSource?: boolean;
}) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const stopPoint = createStopPoint();
  let { lostRequest, lastRequest } = params;
  let hasEnded = false;
  const stackFetch: typeof fetch = async (input, init) => {
    const request = describeRequest(input, init);
    hasEnded ||= lastRequest !== undefined && request.includes(lastRequest);
    if (hasEnded) throw new TypeError("The process has ended");
    if (lostRequest && request.includes(lostRequest)) {
      lostRequest = undefined;
      throw new TypeError("fetch failed");
    }
    await stopPoint.reach(request);
    return fetch(input, init);
  };
  const { db } = setupDatabaseDeps({
    services: createTestBackendServices(),
    fetch: stackFetch,
  });

  const logger = createLogRecorder();
  const test = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  const storage = new PdfIngestionStorage({
    db,
    objectStorage: createObjectStorageAccess({ logger, fetch: stackFetch })
      .objectStorage,
  });
  test.deps.storage = { pdfIngestion: storage };

  const contentEntityId = randomUUID();
  const sourcePath = `${contentEntityId}/${contentEntityId}.pdf`;
  await backend.db.query(
    `insert into public.content_entities (id, type, external_id, metadata)
       values ($1, 'pdf', $2, '{}')`,
    [contentEntityId, contentEntityId],
  );
  onTestFinished(async () => {
    await storage.removeObjects({ bucket: "pdf-assets", paths: [sourcePath] });
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [contentEntityId],
    );
  });
  if (params.hasSource !== false) {
    await storage.uploadObject({
      bucket: "pdf-assets",
      path: sourcePath,
      bytes: paperBytes,
      contentType: "application/pdf",
      ownerUserId: user.id,
    });
  }
  for (let page = 1; page <= params.readPages; page += 1) {
    await storage.upsertDocumentPage({
      content_entity_id: contentEntityId,
      page_number: page,
      text: recordedChat("page", page).content,
    });
  }
  const job = await storage.insertIngestionJob({
    content_entity_id: contentEntityId,
    user_id: user.id,
    status: params.opened ? "running" : "pending",
    total_pages: params.opened ? PAGE_COUNT : 0,
    model: DEFAULT_PDF_VISION_MODEL,
    transcription_prompt: DEFAULT_PDF_VISION_PROMPT,
    source_storage_path: sourcePath,
    include_extracted_images: false,
  });

  if (!job) throw new Error("The database returned no PDF job");
  const jobId = job.id;

  const work = (recovery: boolean, pageClaimBatchSize: number) =>
    Effect.suspend(() =>
      new PdfIngestionLogic(test.deps)
        .createRunner({ ...runnerConfig, pageClaimBatchSize })
        .run({ jobId, recovery }),
    );
  return {
    ...test,
    user,
    backend,
    stopPoint,
    contentEntityId,
    runUntil: (
      isStopPoint: (point: string) => boolean,
      pageClaimBatchSize = 40,
    ) => stopPoint.runUntil(work(false, pageClaimBatchSize), isStopPoint),
    restart() {
      lastRequest = undefined;
      hasEnded = false;
    },
    recover: () => Effect.runPromise(work(true, 40)),
    pageRequests: (page: number) =>
      test.chatRequests.filter((request) =>
        promptOf(request).includes(`Page number: ${page}.`),
      ),
    async stored() {
      const { rows } = await backend.db.query<{
        status: string;
        error: string | null;
        openings: number | null;
        usage: unknown;
        lifecycle: string;
        metadata: Record<string, unknown>;
        pages: Array<[number, string, number]>;
        texts: number[];
      }>(
        `select j.status, j.error_message as error, j.usage,
                (j.options->>'initialization_attempts')::int as openings,
                e.lifecycle_status as lifecycle, e.metadata,
                (select json_agg(json_build_array(p.page_number, p.status, p.attempts)
                                 order by p.page_number)
                   from public.pdf_ingestion_page_jobs p
                  where p.ingestion_job_id = j.id and p.page_number > $2) as pages,
                (select json_agg(t.page_number order by t.page_number)
                   from public.pdf_document_pages t
                  where t.content_entity_id = e.id and t.page_number > $2) as texts
           from public.pdf_ingestion_jobs j
           join public.content_entities e on e.id = j.content_entity_id
          where j.id = $1`,
        [jobId, params.readPages],
      );
      return rows[0];
    },
  };
}

it("keeps a page that the model answered before the stop", async () => {
  const job = await queueRecordedPaper({ readPages: 10, opened: true });
  const answer = job.chat.respond;
  job.chat.respond = (request) =>
    promptOf(request).includes("Page number: 12.")
      ? waitForStop(request.signal)
      : answer(request);

  await job.runUntil(
    (point) =>
      point.startsWith("POST") && point.includes("/pdf_document_pages"),
  );

  await expect(job.stored()).resolves.toMatchObject({
    status: "running",
    texts: [11],
    pages: [
      [11, "completed", 0],
      [12, "pending", 0],
    ],
    usage: usageOf(recordedChat("page", 11)),
  });
  expect(job.pageRequests(12)[0].signal?.aborted).toBe(true);

  job.chat.respond = answer;
  await expect(job.recover()).resolves.toMatchObject({ status: "completed" });
  expect(job.pageRequests(11)).toHaveLength(1);
  await expect(job.stored()).resolves.toMatchObject({
    status: "completed",
    texts: [11, 12],
    usage: usageOf(
      recordedChat("page", 11),
      recordedChat("page", 12),
      recordedChat("metadata"),
    ),
  });
}, 60_000);

it("keeps the usage of read pages when it stops in the metadata request", async () => {
  const job = await queueRecordedPaper({ readPages: 11, opened: true });
  const answer = job.chat.respond;
  job.chat.respond = async (request) => {
    if (promptOf(request).includes("Page number:")) return answer(request);
    await job.stopPoint.reach("metadata request");
    return waitForStop(request.signal);
  };

  await job.runUntil((point) => point === "metadata request");

  await expect(job.stored()).resolves.toMatchObject({
    status: "running",
    pages: [[12, "completed", 0]],
    usage: usageOf(recordedChat("page", 12)),
  });
  expect(job.chatRequests.at(-1)?.signal?.aborted).toBe(true);
}, 60_000);

it("ends an early index request with its job", async () => {
  const job = await queueRecordedPaper({ readPages: 10, opened: true });
  const answer = job.chat.respond;
  job.chat.respond = async (request) => {
    if (!promptOf(request).includes("Page number: 12.")) return answer(request);
    await job.stopPoint.reach("last page");
    return waitForStop(request.signal);
  };
  const signals: AbortSignal[] = [];
  job.deps.services.pdfIngestion.dispatchIndexContent = () =>
    attempt((signal) => {
      signals.push(signal);
      return waitForStop(signal);
    });

  await job.runUntil((point) => point === "last page", 1);

  expect(signals.map((signal) => signal.aborted)).toEqual([true]);
}, 60_000);

it("gives the opening back and releases the renderer when it stops", async () => {
  const job = await queueRecordedPaper({ readPages: 12, opened: false });
  const renderer = new PdfDocumentRendererService({
    logger: job.logger,
    childProcessEntryPath: path.resolve(
      __dirname,
      "../../background-workers/workers/pdf-document-renderer.ts",
    ),
  });
  const inProcess = job.deps.services.pdfDocumentRenderer;
  job.deps.services.pdfDocumentRenderer = {
    createSession: () => renderer.createSession(),
    openDocument: async (bytes, session) => {
      const opening = renderer.openDocument(bytes, session);
      opening.catch(() => {});
      await job.stopPoint.reach("open the PDF");
      return opening;
    },
  };
  const childProcesses = () =>
    process
      .getActiveResourcesInfo()
      .filter((resource) => resource === "ProcessWrap").length;
  const before = childProcesses();

  await job.runUntil((point) => point === "open the PDF");

  expect(childProcesses()).toBe(before);
  await expect(job.stored()).resolves.toMatchObject({
    status: "running",
    error: null,
    openings: 0,
    lifecycle: expect.not.stringMatching("failed"),
  });

  job.deps.services.pdfDocumentRenderer = inProcess;
  await expect(job.recover()).resolves.toMatchObject({ status: "completed" });
}, 60_000);

it("opens a PDF again when the process ended before it stored what it shows", async () => {
  const job = await queueRecordedPaper({
    readPages: 12,
    opened: false,
    lastRequest: "/rpc/memex_write_content_entity_metadata",
  });

  await expect(job.recover()).rejects.toThrow();
  job.restart();
  await expect(job.recover()).resolves.toMatchObject({ status: "completed" });

  await expect(job.stored()).resolves.toMatchObject({
    metadata: {
      page_count: 12,
      canonical_fingerprint: paperRecording.source.sha256,
    },
  });
}, 60_000);

it("keeps a failed job open until its PDF shows the failure", async () => {
  const job = await queueRecordedPaper({
    readPages: 12,
    opened: false,
    hasSource: false,
    lastRequest: "/rpc/memex_write_content_entity_metadata",
  });

  await expect(job.recover()).rejects.toThrow();
  await expect(job.stored()).resolves.toMatchObject({ status: "running" });

  job.restart();
  await expect(job.recover()).resolves.toMatchObject({ status: "failed" });
  await expect(job.stored()).resolves.toMatchObject({
    status: "failed",
    lifecycle: "failed",
    metadata: { ingestion_error: expect.any(String) },
  });
}, 60_000);

it("counts the usage of a page one time when a later write is lost", async () => {
  const job = await queueRecordedPaper({
    readPages: 11,
    opened: true,
    lostRequest: '"lifecycle_status":"indexing-done"',
  });

  await expect(job.recover()).resolves.toMatchObject({ status: "completed" });

  await expect(job.stored()).resolves.toMatchObject({
    lifecycle: "indexing-done",
    usage: usageOf(recordedChat("page", 12), recordedChat("metadata")),
  });
}, 60_000);

it("does not index again when it stopped in the tagging", async () => {
  const job = await queueRecordedPaper({ readPages: 12, opened: true });
  await job.backend.db.query(
    `insert into public.content_processing_requests
         (source, user_id, content_entity_id, content_type, original_payload,
          overall_status, auto_tagging_status)
       values ('test', $1, $2, 'pdf', '{}', 'running', 'pending')`,
    [job.user.id, job.contentEntityId],
  );
  const { pdfIngestion } = job.deps.services;
  const tag = pdfIngestion.dispatchAutoTagContent;
  pdfIngestion.dispatchAutoTagContent = () =>
    attempt(async (signal) => {
      // The index request answers at once, and its result is stored first.
      await new Promise((resolve) => setTimeout(resolve, 500));
      await job.stopPoint.reach("tag the PDF");
      return waitForStop(signal);
    });

  await job.runUntil((point) => point === "tag the PDF");
  expect(job.indexDispatches).toHaveLength(1);

  pdfIngestion.dispatchAutoTagContent = tag;
  await expect(job.recover()).resolves.toMatchObject({ status: "completed" });
  expect(job.indexDispatches).toHaveLength(1);
  expect(job.autoTagDispatches).toHaveLength(1);
}, 60_000);

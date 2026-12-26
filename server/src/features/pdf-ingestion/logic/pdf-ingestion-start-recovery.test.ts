import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createWorkerFunctionDeps } from "../../background-workers/workers/dependencies";
import { createPdfIngestionRunner } from "../../background-workers/workers/runners/pdf-ingestion";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { saveContentEntity } from "../../page-interactions/handlers/save-content-entity";
import { PdfIngestionService } from "../services/pdf-ingestion-service";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { PdfIngestionStorage } from "../storage/pdf-ingestion-storage";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
  paperRecording,
  runnerConfig,
} from "../utils/test-pdf-ingestion-deps";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";

const bucket = "pdf-assets";
const PAPER_URL = "https://arxiv.org/pdf/2406.00693v2";
const SOURCE_MOVE = /^POST \S+\/object\/move/;

/** A new upload on the test stack, with real database and object storage. */
async function uploadPaper() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  let lastRequest: RegExp | undefined;
  let hasEnded = false;
  let refusedRequest: RegExp | undefined;
  let beforeMove: (() => Promise<unknown>) | undefined;
  const stackFetch: typeof fetch = async (input, init) => {
    const request = describeRequest(input, init);
    hasEnded ||= lastRequest?.test(request) ?? false;
    if (hasEnded) throw new TypeError("The process has ended");
    if (refusedRequest?.test(request)) throw new TypeError("fetch failed");
    if (SOURCE_MOVE.test(request)) {
      const action = beforeMove;
      beforeMove = undefined;
      await action?.();
    }
    return fetch(input, init);
  };
  const logger = createLogRecorder();
  const services = {
    ...createTestBackendServices({
      overrides: { openRouter: { chatResponse: { content: "A figure" } } },
    }),
    logger,
  };
  const { db } = setupDatabaseDeps({ services, fetch: stackFetch });
  const storage = new PdfIngestionStorage({
    db,
    objectStorage: createObjectStorageAccess({ logger, fetch: stackFetch })
      .objectStorage,
  });
  const { deps, chatRequests, sourceResponses } = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  deps.storage = { pdfIngestion: storage };
  // The functions of the test stack do the indexing and the tagging.
  let onIndexing: (() => void) | undefined;
  deps.services.pdfIngestion = new PdfIngestionService({
    logger,
    functionsUrl: backend.stack.functionsUrl,
    functionsApiKey: backend.stack.publishableKey,
    backgroundWorkerServiceToken: backend.stack.backgroundWorkerToken,
    fetchImpl: async (input, init) => {
      if (onIndexing && String(input).endsWith("/index-content")) {
        onIndexing();
        return new Promise<never>(() => {});
      }
      return fetch(input, init);
    },
  });
  deps.saveContentEntityFn = saveContentEntity;
  deps.saveContentEntityDeps = createWorkerFunctionDeps({
    db,
    services,
    requestUrl: "http://localhost/background-workers/pdf-ingestion",
  });

  // Bytes after the end of the file give each test its own PDF.
  const bytes = new Uint8Array([
    ...paperBytes,
    ...new TextEncoder().encode(`\n% ${randomUUID()}\n`),
  ]);
  const upload = async (userId = user.id) => {
    const path = `pending/${userId}/${randomUUID()}/paper.pdf`;
    await storage.uploadObject({
      bucket,
      path,
      bytes,
      contentType: "application/pdf",
      ownerUserId: userId,
    });
    return path;
  };
  const storagePath = await upload();
  const logic = new PdfIngestionLogic(deps);
  const processingRequestId = randomUUID();
  const startedJobs: string[] = [];
  const readJobs = async () => {
    const { rows } = await backend.db.query<{
      id: string;
      status: string;
      content_entity_id: string;
    }>(
      `select id, status, content_entity_id
         from public.pdf_ingestion_jobs where user_id = $1`,
      [user.id],
    );
    return rows;
  };
  const createWorker = () =>
    createPdfIngestionRunner({
      db,
      childProcessEntryPath: "unused",
      consoleLike: { log() {}, warn() {}, error() {} },
      logic: {
        initializePdfSource: logic.initializePdfSource.bind(logic),
        createRunner(config) {
          const runner = logic.createRunner(config);
          return {
            run: (call) => runner.run(call),
            // Other tests keep unfinished jobs in the same database.
            listUnfinishedJobIds: () =>
              Effect.gen(function* () {
                const ids = yield* runner.listUnfinishedJobIds();
                const own = yield* Effect.promise(readJobs);
                return ids.filter((id) => own.some((job) => job.id === id));
              }),
            // This test has no old job. Those in the database are not its own.
            endOldJobs: () => Effect.void,
          };
        },
      },
    });
  const save = (source: {
    storagePath: string;
    processingRequestId: string;
    userId?: string;
  }) =>
    runBoundaryEffect(
      logic.initializePdfSource({
        payload: {
          userId: source.userId ?? user.id,
          processingRequestId: source.processingRequestId,
          sourceStorage: { storagePath: source.storagePath, bucket },
        },
        startIngestion: (jobId) => startedJobs.push(jobId),
      }),
    );
  return {
    bytes,
    chatRequests,
    readJobs,
    startedJobs,
    /** Runs the action once, before the next request that moves a source. */
    beforeNextMove(action: () => Promise<unknown>) {
      beforeMove = action;
    },
    async startWorker() {
      const worker = createWorker();
      await worker.start();
      await expect
        .poll(async () => (await readJobs())[0]?.status, { timeout: 30_000 })
        .toMatch(/completed|failed/);
      await worker.stop();
      return (await readJobs())[0]!;
    },
    /** Stops the worker when it has read all pages and waits for the index. */
    async stopWorkerInLastIndexing() {
      const waiting = Promise.withResolvers<void>();
      onIndexing = waiting.resolve;
      const worker = createWorker();
      await worker.start();
      await waiting.promise;
      await worker.stop();
      onIndexing = undefined;
    },
    /** What the worker does for the job that the last save started. */
    runStartedJob: () =>
      runBoundaryEffect(
        logic
          .createRunner(runnerConfig)
          .run({ jobId: startedJobs.at(-1)!, recovery: false }),
      ),
    /** Each request that matches gets no answer, as in an outage. */
    refuse(request: RegExp | undefined) {
      refusedRequest = request;
    },
    async readUpload(path = storagePath) {
      const { data } = await storage.downloadObject({ bucket, path });
      return data && new Uint8Array(await data.arrayBuffer());
    },
    /** Ends the process at the first request that matches. */
    endAt(request: RegExp | undefined) {
      lastRequest = request;
      hasEnded = false;
    },
    save: () => save({ storagePath, processingRequestId }),
    /** A person saves the link of the file. */
    saveLink(userId: string) {
      sourceResponses.set(PAPER_URL, {
        status: 200,
        contentType: "application/pdf",
        bytes,
      });
      return runBoundaryEffect(
        logic.initializePdfSource({
          payload: {
            userId,
            processingRequestId: randomUUID(),
            sourceUrl: PAPER_URL,
          },
          startIngestion: (jobId) => startedJobs.push(jobId),
        }),
      );
    },
    userId: user.id,
    createOtherUser: async () => (await backend.createUser()).id,
    /** Another person uploads the same file. */
    async saveUploadOf(userId: string) {
      const path = await upload(userId);
      const processingRequestId = randomUUID();
      const { contentEntityId } = await save({
        storagePath: path,
        processingRequestId,
        userId,
      });
      return { contentEntityId, path };
    },
    /** The person adds the same file a second time. */
    saveAgain: async () =>
      save({
        storagePath: await upload(),
        processingRequestId: randomUUID(),
      }),
    /** The first step of the worker for the job that the save started. */
    openStartedJob: () =>
      runBoundaryEffect(
        logic.initializePdfIngestionJob({
          jobId: startedJobs.at(-1)!,
          pageJobMaxAttempts: 5,
        }),
      ),
    /** The pages whose text the search has. */
    async readIndexedPages(contentEntityId: string) {
      const { rows } = await backend.db.query<{ page: number }>(
        `select distinct generate_series(
                  (metadata->>'pageStart')::int, (metadata->>'pageEnd')::int
                ) as page
           from public.content_search_chunks
          where content_entity_id = $1 and chunk_type = 'text_chunk'
          order by page`,
        [contentEntityId],
      );
      return rows.map(({ page }) => page);
    },
    async countDescribedImages(contentEntityId: string) {
      const { rows } = await backend.db.query<{ count: number }>(
        `select count(*)::int from public.content_entities
          where type = 'selector' and external_id = $1
            and metadata->>'description' is not null`,
        [contentEntityId],
      );
      return rows[0]!.count;
    },
    async stored(contentEntityId: string) {
      const path = `${contentEntityId}/${contentEntityId}.pdf`;
      onTestFinished(async () => {
        await storage.removeObjects({ bucket, paths: [path] });
        await backend.db.query(
          "delete from public.content_entities where type = 'selector' and external_id = $1",
          [contentEntityId],
        );
        await backend.db.query(
          "delete from public.content_entities where id = $1",
          [contentEntityId],
        );
      });
      const { rows: jobs } = await backend.db.query(
        `select id, status, total_pages, source_storage_path,
                (select count(*)::int from public.pdf_ingestion_page_jobs p
                  where p.ingestion_job_id = j.id) as page_jobs
           from public.pdf_ingestion_jobs j where content_entity_id = $1`,
        [contentEntityId],
      );
      const { data } = await storage.downloadObject({ bucket, path });
      return {
        jobs,
        path,
        source: data && new Uint8Array(await data.arrayBuffer()),
      };
    },
  };
}

it.each([
  ["the entity", /^POST \S+\/content_entities/],
  ["the job", /^POST \S+\/pdf_ingestion_jobs/],
  ["the source of the job", SOURCE_MOVE],
  ["the page jobs", /seed_pdf_ingestion_page_jobs/],
])(
  "completes a save whose process ended before it stored %s",
  async (_part, request) => {
    const paper = await uploadPaper();
    paper.endAt(request);
    await expect(paper.save()).rejects.toThrow();
    paper.endAt(undefined);

    const { contentEntityId } = await paper.save();
    await paper.openStartedJob();

    const { jobs, path, source } = await paper.stored(contentEntityId);
    expect(source).toEqual(paper.bytes);
    expect(jobs).toEqual([
      {
        id: expect.any(String),
        status: "running",
        total_pages: 12,
        source_storage_path: path,
        page_jobs: 12,
      },
    ]);
  },
  60_000,
);

async function expectIndexedOnce(
  paper: Awaited<ReturnType<typeof uploadPaper>>,
  contentEntityId: string,
) {
  const { jobs, path, source } = await paper.stored(contentEntityId);
  expect(jobs).toEqual([
    {
      id: expect.any(String),
      status: "completed",
      total_pages: 12,
      source_storage_path: path,
      page_jobs: 12,
    },
  ]);
  expect(source).toEqual(paper.bytes);
  // The enrichment of the images goes on after the job.
  await expect
    .poll(() => paper.countDescribedImages(contentEntityId), {
      timeout: 20_000,
    })
    .toBe(
      paperRecording.expected.contentEntities.filter(
        ({ type }) => type === "selector",
      ).length,
    );
}

async function expectReadToTheEnd(
  paper: Awaited<ReturnType<typeof uploadPaper>>,
  contentEntityId: string,
) {
  await expectIndexedOnce(paper, contentEntityId);
  await expect(paper.readUpload()).resolves.toBeNull();
}

it("reads a PDF whose save ended before it moved the source, without a new save", async () => {
  const paper = await uploadPaper();
  paper.endAt(SOURCE_MOVE);
  await expect(paper.save()).rejects.toThrow();
  paper.endAt(undefined);

  const job = await paper.startWorker();

  await expectReadToTheEnd(paper, job.content_entity_id);
}, 60_000);

it("reads a PDF whose upload the save could neither move nor copy", async () => {
  const paper = await uploadPaper();
  paper.refuse(/^POST \S+\/object\/(move|pdf-assets\/)/);
  const { contentEntityId } = await paper.save();
  await expect(paper.readUpload()).resolves.toEqual(paper.bytes);
  paper.refuse(undefined);

  await paper.startWorker();

  await expectReadToTheEnd(paper, contentEntityId);
}, 60_000);

it("leaves the upload in its place while the object store is down", async () => {
  const paper = await uploadPaper();
  paper.endAt(SOURCE_MOVE);
  await expect(paper.save()).rejects.toThrow();
  paper.endAt(undefined);
  paper.refuse(/^GET \S+\/object\//);

  const job = await paper.startWorker();
  paper.refuse(undefined);

  expect(job.status).toBe("failed");
  await expect(paper.readUpload()).resolves.toEqual(paper.bytes);
  const { source } = await paper.stored(job.content_entity_id);
  expect(source).toBeNull();
}, 60_000);

it("does not fail a PDF when a worker starts before the save moves the source", async () => {
  const paper = await uploadPaper();
  paper.beforeNextMove(() => paper.startWorker());

  const { contentEntityId } = await paper.save();

  await expectReadToTheEnd(paper, contentEntityId);
}, 60_000);

it("keeps the source of a job that still runs", async () => {
  const paper = await uploadPaper();
  const first = await paper.save();

  // The answer of the first run was lost, so the save starts again.
  await paper.save();

  const { jobs, source } = await paper.stored(first.contentEntityId);
  expect(source).toEqual(paper.bytes);
  expect(jobs).toMatchObject([{ id: first.jobId, page_jobs: 12 }]);
  expect(paper.startedJobs).toEqual([first.jobId, first.jobId]);
}, 60_000);

it("indexes a PDF whose worker stopped before the last indexing when a person saves it again", async () => {
  const paper = await uploadPaper();
  const { contentEntityId, jobId } = await paper.save();
  await paper.stopWorkerInLastIndexing();
  expect(await paper.readJobs()).toMatchObject([
    { id: jobId, status: "running" },
  ]);
  await expect(paper.readIndexedPages(contentEntityId)).resolves.toEqual([]);
  const paidRequests = paper.chatRequests.length;

  const again = await paper.saveAgain();

  expect(again).toMatchObject({
    contentEntityId,
    isNew: false,
    entity: { status: "indexing-done" },
  });
  expect(paper.startedJobs).toEqual([jobId, jobId]);
  await expect(paper.runStartedJob()).resolves.toMatchObject({
    status: "completed",
  });
  await expect(paper.readIndexedPages(contentEntityId)).resolves.toEqual(
    paperRecording.expected.documentPages.map((page) => page.page_number),
  );
  expect(paper.chatRequests).toHaveLength(paidRequests);
  await expectReadToTheEnd(paper, contentEntityId);
}, 60_000);

/** The first person's save stores the file and the item, but no job. */
async function savePaperWithoutJob() {
  const paper = await uploadPaper();
  paper.endAt(/^POST \S+\/pdf_ingestion_jobs/);
  await expect(paper.saveLink(paper.userId)).rejects.toThrow();
  paper.endAt(undefined);
  return { paper, otherUserId: await paper.createOtherUser() };
}

it("reads the link of a PDF whose file belongs to another person", async () => {
  const { paper, otherUserId } = await savePaperWithoutJob();

  const { contentEntityId } = await paper.saveLink(otherUserId);
  await expect(paper.runStartedJob()).resolves.toMatchObject({
    status: "completed",
  });

  await expectIndexedOnce(paper, contentEntityId);
}, 60_000);

it("keeps no second copy of an uploaded PDF whose file belongs to another person", async () => {
  const { paper, otherUserId } = await savePaperWithoutJob();

  const { contentEntityId, path } = await paper.saveUploadOf(otherUserId);
  await expect(paper.runStartedJob()).resolves.toMatchObject({
    status: "completed",
  });

  expect(await paper.readUpload(path)).toBeNull();
  await expectIndexedOnce(paper, contentEntityId);
}, 60_000);

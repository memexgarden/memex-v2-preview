/** PDF jobs that are older than the recovery window, on the real database. */
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { createPdfIngestionRunner } from "../../background-workers/workers/runners/pdf-ingestion";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import { createTestBackend } from "../../core/tests/api";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { hoursAgo, setUpOldRequests } from "../../core/tests/test-old-requests";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { PdfIngestionStorage } from "../storage/pdf-ingestion-storage";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
} from "../utils/test-pdf-ingestion-deps";
import { hashPdfBytes } from "../utils/pdf-source-identity";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";

const message =
  "The reading of this PDF stopped before it finished. Save the PDF again to retry.";

async function setUp() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const requests = await setUpOldRequests(backend);
  const { addRequest, deps: functionDeps, user } = requests;
  const jobIds = new Set<string>();

  class OwnJobsStorage extends PdfIngestionStorage {
    override async listUnfinishedIngestionJobs(updatedSince: string) {
      const jobs = await super.listUnfinishedIngestionJobs(updatedSince);
      return jobs.filter(({ id }) => jobIds.has(id));
    }
    override listOldIngestionJobs(
      params: Parameters<PdfIngestionStorage["listOldIngestionJobs"]>[0],
    ) {
      return super
        .listOldIngestionJobs(params)
        .pipe(Effect.map((ids) => ids.filter((id) => jobIds.has(id))));
    }
  }
  const logger = createLogRecorder();
  const { deps, sourceResponses } = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  const { objectStorage } = createObjectStorageAccess({ logger });
  const logic = new PdfIngestionLogic({
    ...deps,
    storage: {
      pdfIngestion: new OwnJobsStorage({ db: functionDeps.db, objectStorage }),
    },
    services: {
      ...deps.services,
      workOwnership: functionDeps.services.workOwnership,
    },
    saveContentEntityDeps: functionDeps,
  });
  const createRunner = () =>
    createPdfIngestionRunner({
      db: functionDeps.db,
      childProcessEntryPath: "unused",
      consoleLike: { log() {}, warn() {}, error() {} },
      logic,
    });
  // The comment at the end gives each test its own PDF.
  const pdfBytes = new Uint8Array([
    ...paperBytes,
    ...new TextEncoder().encode(`\n%${randomUUID()}\n`),
  ]);
  const sourceUrl = "https://arxiv.org/pdf/2406.00693v2.pdf";
  sourceResponses.set(sourceUrl, { status: 200, bytes: pdfBytes });
  return {
    ...requests,
    fingerprint: hashPdfBytes(pdfBytes),
    /** A newer job of the PDF, which read all its pages. */
    async storeRead({ entityId }: { entityId: string }, status = "completed") {
      const { rows } = await backend.db.query<{ id: string }>(
        `insert into public.pdf_ingestion_jobs
           (content_entity_id, user_id, status, model, transcription_prompt,
            source_storage_path)
         values ($1, $2, $3, 'model', 'prompt', 'path') returning id`,
        [entityId, user.id, status],
      );
      await backend.db.query(
        "update public.content_entities set lifecycle_status = 'indexing-done' where id = $1",
        [entityId],
      );
      return {
        async read(saveId: string) {
          const result = await backend.db.query(
            `select j.*, r.overall_status, r.last_error_message
               from public.pdf_ingestion_jobs j,
                    public.content_processing_requests r
              where j.id = $1 and r.id = $2`,
            [rows[0]!.id, saveId],
          );
          return result.rows[0];
        },
      };
    },
    /** A new save of the PDF. The page work of its job does not start. */
    saveAgain: () =>
      runBoundaryEffect(
        logic.initializePdfSource({
          payload: { userId: user.id, sourceUrl },
          startIngestion: () => {},
        }),
      ),
    /** Whether a save waits for the process that has the job. */
    async isAwaited(jobId: string) {
      const { rows } = await backend.db.query(
        `select 1 from pg_locks
          where locktype = 'advisory' and not granted
            and (classid::bigint << 32 | objid::bigint) = hashtextextended($1, 0)`,
        [`pdf-ingestion:${jobId}`],
      );
      return rows.length > 0;
    },
    /** The jobs of the PDF, the newest first. */
    async readJobs(entityId: string) {
      const { rows } = await backend.db.query<{ id: string; status: string }>(
        `select id, status from public.pdf_ingestion_jobs
          where content_entity_id = $1 order by created_at desc`,
        [entityId],
      );
      return rows;
    },
    start: async (waitForRuns?: () => Promise<void>) => {
      const runner = createRunner();
      await runner.start();
      await waitForRuns?.();
      await runner.stop();
    },
    /** A PDF whose job is that old, with the save that waits for it. */
    async addPdf(hours: number, fingerprint?: string) {
      const entityId = randomUUID();
      const jobId = randomUUID();
      const saveId = await addRequest({
        updated_at: hoursAgo(hours),
        content_type: "pdf",
        current_stage: "auto_tagging",
        fetch_status: "completed",
        enrichment_status: "skipped",
        indexing_status: "skipped",
      });
      await backend.db.query(
        `insert into public.content_entities (id, type, user_id, external_id, metadata)
         values ($1, 'pdf', $2, $3, '{"title": "2406.00693v2"}')`,
        [entityId, user.id, fingerprint ?? entityId],
      );
      onTestFinished(async () => {
        await backend.db.query(
          "delete from public.content_entities where id = $1",
          [entityId],
        );
      });
      await backend.db.query(
        `insert into public.pdf_ingestion_jobs
           (id, content_entity_id, user_id, status, model, transcription_prompt,
            source_storage_path, options, updated_at)
         values ($1, $2, $3, 'running', 'model', 'prompt', 'path', $4, $5)`,
        [
          jobId,
          entityId,
          user.id,
          { processing_request_id: saveId },
          hoursAgo(hours),
        ],
      );
      jobIds.add(jobId);
      const read = async () => {
        const { rows } = await backend.db.query(
          `select j.status, j.error_message, j.processed_pages, e.lifecycle_status,
                  e.metadata->>'ingestion_error' as entity_error,
                  r.overall_status as save, r.last_error_message as save_error
             from public.pdf_ingestion_jobs j
             join public.content_entities e on e.id = j.content_entity_id
             join public.content_processing_requests r on r.id = $2
            where j.id = $1`,
          [jobId, saveId],
        );
        return rows[0];
      };
      const touch = () =>
        backend.db.query(
          "update public.pdf_ingestion_jobs set processed_pages = 1 where id = $1",
          [jobId],
        );
      return { entityId, jobId, saveId, read, touch };
    },
  };
}

test("an old PDF job ends as failed with its PDF and its save", async () => {
  const { addPdf, start } = await setUp();
  const pdf = await addPdf(25);

  await start();

  expect(await pdf.read()).toMatchObject({
    status: "failed",
    error_message: message,
    lifecycle_status: "failed",
    entity_error: message,
    save: "failed",
    save_error: message,
  });
});

test("an old job of a PDF that was read since ends alone", async () => {
  const { addPdf, addRequest, start, storeRead } = await setUp();
  const pdf = await addPdf(25);
  const newer = await storeRead(pdf);
  const save = await addRequest({
    content_type: "pdf",
    content_entity_id: pdf.entityId,
    current_stage: "auto_tagging",
    fetch_status: "completed",
    enrichment_status: "skipped",
    indexing_status: "completed",
    auto_tagging_status: "running",
  });
  const before = await newer.read(save);

  await start();

  expect(await pdf.read()).toMatchObject({
    status: "failed",
    error_message: message,
    lifecycle_status: "indexing-done",
    entity_error: null,
  });
  expect(await newer.read(save)).toEqual(before);
});

test("the database keeps one open job for a PDF", async () => {
  const { addPdf, storeRead } = await setUp();
  const pdf = await addPdf(25);

  await expect(storeRead(pdf, "running")).rejects.toThrow(
    "pdf_ingestion_jobs_active_content_entity_id_idx",
  );
});

test("a long PDF job that still runs stays as it is", async () => {
  const { addPdf, otherProcess, start } = await setUp();
  const live = await addPdf(25);
  const free = await addPdf(25);
  const before = await live.read();

  await Effect.runPromise(
    otherProcess.hold(
      `pdf-ingestion:${live.jobId}`,
      Effect.promise(() => start()),
    ),
  );

  expect(await live.read()).toEqual(before);
  expect(await free.read()).toMatchObject({ status: "failed" });
});

test("a job that changes while the start ends it stays unfinished", async () => {
  const { addPdf, onRequest, start } = await setUp();
  const pdf = await addPdf(25);
  const before = await pdf.read();
  let isWritten = false;
  onRequest(async (request) => {
    if (
      !request.startsWith("PATCH") ||
      !request.includes("/pdf_ingestion_jobs?") ||
      !request.includes(pdf.jobId)
    )
      return;
    isWritten = true;
    await pdf.touch();
  });

  await start();

  expect(isWritten).toBe(true);
  expect(await pdf.read()).toEqual({ ...before, processed_pages: 1 });
});

/** An old job that has its end mark, because the worker stopped after it. */
async function setUpMarkedJob() {
  const test = await setUp();
  const { addPdf, fingerprint, onRequest, start } = test;
  const pdf = await addPdf(25, fingerprint);
  const before = await pdf.read();
  let isStopped = false;
  onRequest(async (request) => {
    if (isStopped) throw new TypeError("The worker stopped");
    isStopped = request.startsWith("PATCH") && request.includes(pdf.jobId);
  });
  await start();
  expect(isStopped).toBe(true);
  expect(await pdf.read()).toEqual(before);
  onRequest(async () => {});
  return { ...test, pdf };
}

test("a new save of a PDF gets its own job when a stop cut off the old end", async () => {
  const { pdf, readJobs, saveAgain } = await setUpMarkedJob();

  const saved = await saveAgain();

  expect(saved).toMatchObject({ contentEntityId: pdf.entityId, isNew: false });
  expect(await readJobs(pdf.entityId)).toEqual([
    { id: saved.jobId, status: "running" },
    { id: pdf.jobId, status: "failed" },
  ]);
  expect(await pdf.read()).toMatchObject({
    error_message: message,
    lifecycle_status: "indexing-started",
    entity_error: null,
    save: "failed",
    save_error: message,
  });
});

test("a new save ends the old job when the process that has it stops before the end", async () => {
  const { isAwaited, otherProcess, pdf, readJobs, saveAgain, start } =
    await setUpMarkedJob();
  let stop = () => {};
  const isHeld = new Promise<void>((resolve) => (stop = resolve));
  let isTaken = () => {};
  const taken = new Promise<void>((resolve) => (isTaken = resolve));
  const stopping = Effect.runPromise(
    otherProcess.runIfFree(
      `pdf-ingestion:${pdf.jobId}`,
      Effect.promise(() => {
        isTaken();
        return isHeld;
      }),
    ),
  );
  await taken;
  const saving = saveAgain();
  // The save cannot give the PDF a second job before the first one ended.
  await start();
  expect(await readJobs(pdf.entityId)).toHaveLength(1);
  await expect.poll(() => isAwaited(pdf.jobId)).toBe(true);
  stop();
  await stopping;

  const { jobId } = await saving;

  expect(await readJobs(pdf.entityId)).toEqual([
    { id: jobId, status: "running" },
    { id: pdf.jobId, status: "failed" },
  ]);
});

test("the next start finishes the end of a job that a stop cut off", async () => {
  const { pdf, start } = await setUpMarkedJob();

  await start(() =>
    expect.poll(async () => (await pdf.read())?.status).toBe("failed"),
  );

  expect(await pdf.read()).toMatchObject({
    status: "failed",
    error_message: message,
    lifecycle_status: "failed",
    entity_error: message,
    processed_pages: 0,
    save: "failed",
    save_error: message,
  });
});

test("a job that cannot be ended does not stop the others", async () => {
  const { addPdf, onRequest, reported, start } = await setUp();
  const broken = await addPdf(26);
  const next = await addPdf(25);
  onRequest(async (request) => {
    if (request.startsWith("PATCH") && request.includes(broken.jobId))
      throw new TypeError("fetch failed");
  });

  await start();

  expect(await broken.read()).toMatchObject({ status: "running" });
  expect(await next.read()).toMatchObject({ status: "failed" });
  expect(reported).toEqual([expect.stringContaining("fetch failed")]);
});

/** PDF jobs that are older than the recovery window, on the real database. */
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { createPdfIngestionRunner } from "../../background-workers/workers/runners/pdf-ingestion";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import { createTestBackend } from "../../core/tests/api";
import { hoursAgo, setUpOldRequests } from "../../core/tests/test-old-requests";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { PdfIngestionStorage } from "../storage/pdf-ingestion-storage";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
} from "../utils/test-pdf-ingestion-deps";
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
  const { deps } = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  const { objectStorage } = createObjectStorageAccess({ logger });
  const runner = createPdfIngestionRunner({
    db: functionDeps.db,
    childProcessEntryPath: "unused",
    consoleLike: { log() {}, warn() {}, error() {} },
    logic: new PdfIngestionLogic({
      ...deps,
      storage: {
        pdfIngestion: new OwnJobsStorage({
          db: functionDeps.db,
          objectStorage,
        }),
      },
      services: {
        ...deps.services,
        workOwnership: functionDeps.services.workOwnership,
      },
      saveContentEntityDeps: functionDeps,
    }),
  });
  return {
    ...requests,
    start: async () => {
      await runner.start();
      await runner.stop();
    },
    /** A PDF whose job is that old, with the save that waits for it. */
    async addPdf(hours: number) {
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
        `insert into public.content_entities (id, type, user_id, metadata)
         values ($1, 'pdf', $2, '{"title": "2406.00693v2"}')`,
        [entityId, user.id],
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
      return { jobId, saveId, read, touch };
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

test("a long PDF job that still runs stays as it is", async () => {
  const { addPdf, otherProcess, start } = await setUp();
  const live = await addPdf(25);
  const free = await addPdf(25);
  const before = await live.read();

  await Effect.runPromise(
    otherProcess.hold(`pdf-ingestion:${live.jobId}`, Effect.promise(start)),
  );

  expect(await live.read()).toEqual(before);
  expect(await free.read()).toMatchObject({ status: "failed" });
});

test("a job that changes while the start ends it stays unfinished", async () => {
  const { addPdf, onRequest, start } = await setUp();
  const pdf = await addPdf(25);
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
  expect(await pdf.read()).toMatchObject({
    status: "running",
    processed_pages: 1,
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

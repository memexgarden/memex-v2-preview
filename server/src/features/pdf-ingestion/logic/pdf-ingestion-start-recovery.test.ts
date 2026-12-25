import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { PdfIngestionStorage } from "../storage/pdf-ingestion-storage";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
} from "../utils/test-pdf-ingestion-deps";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";

const bucket = "pdf-assets";

/** A new upload on the test stack, with real database and object storage. */
async function uploadPaper() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  let lastRequest: RegExp | undefined;
  let hasEnded = false;
  const stackFetch: typeof fetch = async (input, init) => {
    hasEnded ||= lastRequest?.test(describeRequest(input, init)) ?? false;
    if (hasEnded) throw new TypeError("The process has ended");
    return fetch(input, init);
  };
  const logger = createLogRecorder();
  const { db } = setupDatabaseDeps({
    services: createTestBackendServices(),
    fetch: stackFetch,
  });
  const storage = new PdfIngestionStorage({
    db,
    objectStorage: createObjectStorageAccess({ logger, fetch: stackFetch })
      .objectStorage,
  });
  const { deps } = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  deps.storage = { pdfIngestion: storage };

  // Bytes after the end of the file give each test its own PDF.
  const bytes = new Uint8Array([
    ...paperBytes,
    ...new TextEncoder().encode(`\n% ${randomUUID()}\n`),
  ]);
  const storagePath = `pending/${user.id}/${randomUUID()}/paper.pdf`;
  await storage.uploadObject({
    bucket,
    path: storagePath,
    bytes,
    contentType: "application/pdf",
    ownerUserId: user.id,
  });
  const logic = new PdfIngestionLogic(deps);
  const processingRequestId = randomUUID();
  const startedJobs: string[] = [];
  return {
    bytes,
    startedJobs,
    /** Ends the process at the first request that matches. */
    endAt(request: RegExp | undefined) {
      lastRequest = request;
      hasEnded = false;
    },
    save: () =>
      runBoundaryEffect(
        logic.initializePdfSource({
          payload: {
            userId: user.id,
            processingRequestId,
            sourceStorage: { storagePath, bucket },
          },
          startIngestion: (jobId) => startedJobs.push(jobId),
        }),
      ),
    /** The first step of the worker for the job that the save started. */
    openStartedJob: () =>
      runBoundaryEffect(
        logic.initializePdfIngestionJob({
          jobId: startedJobs.at(-1)!,
          pageJobMaxAttempts: 5,
        }),
      ),
    async stored(contentEntityId: string) {
      const path = `${contentEntityId}/${contentEntityId}.pdf`;
      onTestFinished(async () => {
        await storage.removeObjects({ bucket, paths: [path] });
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
  ["the source of the job", /^POST \S+\/object\/move/],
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

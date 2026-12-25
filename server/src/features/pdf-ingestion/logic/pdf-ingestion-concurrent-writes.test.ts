import { randomUUID } from "node:crypto";
import { describe, expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { PdfNativeDocumentService } from "../services/pdf-native-document-service";
import { PdfIngestionStorage } from "../storage/pdf-ingestion-storage";
import { TestPdfIngestionStorage } from "../storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
} from "../utils/test-pdf-ingestion-deps";
import { PdfIngestionLogic } from "./pdf-ingestion-logic";

/** A stored PDF on the test stack, with the real database and Storage class. */
async function storePdf(metadata: object) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const user = await backend.createUser();
  const logger = createLogRecorder();
  const { db } = setupDatabaseDeps({ services: createTestBackendServices() });
  const storage = new PdfIngestionStorage({
    db,
    objectStorage: createObjectStorageAccess({ logger, fetch }).objectStorage,
  });
  const { deps } = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  deps.storage = { pdfIngestion: storage };

  const contentEntityId = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, external_id, metadata)
       values ($1, 'pdf', $2, $3)`,
    [contentEntityId, contentEntityId, metadata],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [contentEntityId],
    );
  });
  return {
    backend,
    contentEntityId,
    logic: new PdfIngestionLogic(deps),
    storage,
    userId: user.id,
    async stored() {
      const { rows } = await backend.db.query<{
        external_id: string;
        lifecycle_status: string | null;
        metadata: Record<string, unknown>;
      }>(
        `select external_id, lifecycle_status, metadata
           from public.content_entities where id = $1`,
        [contentEntityId],
      );
      return rows[0]!;
    },
  };
}

/** Stores a summary after the run read the metadata and before it writes. */
function storeSummaryAfterRead({
  backend,
  contentEntityId,
  storage,
}: Awaited<ReturnType<typeof storePdf>>) {
  const read = storage.getContentEntityMetadata.bind(storage);
  storage.getContentEntityMetadata = async (id) => {
    const metadata = await read(id);
    await backend.db.query(
      `update public.content_entities
          set metadata = metadata || '{"summary": "By another run"}'
        where id = $1`,
      [contentEntityId],
    );
    return metadata;
  };
}

describe("PDF metadata that two runs write", () => {
  it("keeps the field that the other run stored", async () => {
    const pdf = await storePdf({
      title: "Paper",
      ingestion_error: "The model is gone",
      status: "legacy",
    });
    storeSummaryAfterRead(pdf);

    await pdf.logic.patchContentEntityMetadata({
      contentEntityId: pdf.contentEntityId,
      metadataPatch: {
        status: "indexing-done",
        ingestion_error: null,
        page_count: 12,
      },
    });

    expect(await pdf.stored()).toMatchObject({
      lifecycle_status: "indexing-done",
      metadata: {
        title: "Paper",
        ingestion_error: null,
        page_count: 12,
        summary: "By another run",
      },
    });
    expect((await pdf.stored()).metadata).not.toHaveProperty("status");
  });

  it("keeps it beside a new fingerprint", async () => {
    const pdf = await storePdf({ title: "Paper" });
    storeSummaryAfterRead(pdf);
    const fingerprint = randomUUID();

    await pdf.logic.patchPdfSourceFingerprintBestEffort({
      contentEntityId: pdf.contentEntityId,
      fingerprint,
    });

    expect(await pdf.stored()).toMatchObject({
      external_id: fingerprint,
      metadata: {
        title: "Paper",
        summary: "By another run",
        canonical_fingerprint: fingerprint,
        pdf_source_fingerprint: fingerprint,
      },
    });
  });

  it("writes nothing for a PDF that was deleted", async () => {
    const { logic } = await storePdf({});

    await expect(
      logic.patchContentEntityMetadata({
        contentEntityId: randomUUID(),
        metadataPatch: { page_count: 12 },
      }),
    ).resolves.toBeUndefined();
  });
});

describe("two starts of one PDF", () => {
  it("share the job that the first one stored", async () => {
    const { backend, contentEntityId, logic, storage, userId } = await storePdf(
      {},
    );
    // Both starts look for a job before one of them stores its own.
    const find = storage.findActiveIngestionJob.bind(storage);
    let bothLooked = () => {};
    const looked = new Promise<void>((resolve) => (bothLooked = resolve));
    let looks = 0;
    storage.findActiveIngestionJob = async (id) => {
      const job = await find(id);
      looks += 1;
      if (looks === 2) bothLooked();
      await looked;
      return job;
    };
    const start = (processingRequestId: string) =>
      logic.createPdfIngestionJobForInitialize({
        contentEntityId,
        userId,
        sourceStoragePath: `${contentEntityId}/${contentEntityId}.pdf`,
        sourceFileName: `${contentEntityId}.pdf`,
        processingRequestId,
      });

    const [first, second] = await Promise.all([start("a"), start("b")]);

    expect(second).toBe(first);
    const { rows } = await backend.db.query(
      "select id from public.pdf_ingestion_jobs where content_entity_id = $1",
      [contentEntityId],
    );
    expect(rows).toEqual([{ id: first }]);
  });

  it("finds the source of a save by its request", async () => {
    const { contentEntityId, logic, storage, userId } = await storePdf({});
    const processingRequestId = randomUUID();
    const sourceStoragePath = `${contentEntityId}/${contentEntityId}.pdf`;
    await logic.createPdfIngestionJobForInitialize({
      contentEntityId,
      userId,
      sourceStoragePath,
      sourceFileName: `${contentEntityId}.pdf`,
      processingRequestId,
    });

    await expect(
      storage.findSourcePathOfRequest({ userId, processingRequestId }),
    ).resolves.toBe(sourceStoragePath);
    await expect(
      storage.findSourcePathOfRequest({
        userId: randomUUID(),
        processingRequestId,
      }),
    ).resolves.toBeNull();
  });
});

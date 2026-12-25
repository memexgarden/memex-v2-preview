/**
 * A save of indexed content while the search service is down. The database, its
 * triggers and Qdrant are real. Only the address of Qdrant changes.
 */
import { createHash, randomUUID } from "node:crypto";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import { expect, onTestFinished, test } from "vitest";
import type { AutoTagContentInput } from "../../auto-tagging/types";
import { autoTagContent } from "../../auto-tagging/handlers/auto-tag-content";
import {
  createAiPromptRulesKit,
  pointBackendCodeAtNamespace,
} from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { PdfIngestionLogic } from "../../pdf-ingestion/logic/pdf-ingestion-logic";
import { PdfNativeDocumentService } from "../../pdf-ingestion/services/pdf-native-document-service";
import { PdfIngestionStorage } from "../../pdf-ingestion/storage/pdf-ingestion-storage";
import { TestPdfIngestionStorage } from "../../pdf-ingestion/storage/test-pdf-ingestion-storage";
import type { PdfIngestionInitializeInput } from "../../pdf-ingestion/types";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
  paperBytes,
} from "../../pdf-ingestion/utils/test-pdf-ingestion-deps";
import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import { saveContentEntity } from "./save-content-entity-logic";

const CLOSED_PORT = "http://127.0.0.1:1";

type SavedType = "instagram" | "pdf";

/** An uploaded PDF, with the real start of its ingestion. */
async function uploadPdf(userId: string) {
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
  const logic = new PdfIngestionLogic(deps);
  // Bytes after the end of the file give each test its own PDF.
  const bytes = new Uint8Array([
    ...paperBytes,
    ...new TextEncoder().encode(`\n% ${randomUUID()}\n`),
  ]);
  const sourceStorage = {
    bucket: "pdf-assets" as const,
    storagePath: `pending/${userId}/${randomUUID()}/paper.pdf`,
  };
  await storage.uploadObject({
    bucket: sourceStorage.bucket,
    path: sourceStorage.storagePath,
    bytes,
    contentType: "application/pdf",
    ownerUserId: userId,
  });
  return {
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
    sourceStorage,
    initialize: (payload: PdfIngestionInitializeInput) =>
      runBoundaryEffect(
        logic.initializePdfSource({
          payload,
          startIngestion: () => {
            throw new Error("The PDF is indexed already");
          },
        }),
      ),
  };
}

/** Content without a text, so that its tagging is one of the last steps. */
async function setUpIndexedContent(type: SavedType) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const reader = await backend.createUser();
  const search = new QdrantSearchStorage({
    endpoint: backend.stack.qdrantUrl,
    apiKey: backend.stack.qdrantApiKey,
    collection: backend.stack.qdrantCollection,
  });
  await runBoundaryEffect(search.ensureCollection());

  const pdf = type === "pdf" ? await uploadPdf(reader.id) : undefined;
  const externalId = pdf?.fingerprint ?? randomUUID();
  const content = {
    type,
    external_id: externalId,
    ...(pdf ? {} : { url: `https://www.instagram.com/p/${externalId}/` }),
  };
  const contentId = pdf
    ? randomUUID()
    : mapSharedContentIdDeterministicSync({ type, externalId });
  onTestFinished(async () => {
    await runBoundaryEffect(search.deleteContentPoints(contentId));
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [contentId],
    );
  });
  await backend.db.query(
    `insert into public.content_entities
       (id, type, external_id, metadata, lifecycle_status)
     values ($1, $2, $3, $4, 'indexing-done')`,
    [contentId, type, externalId, content],
  );
  await backend.db.query(
    `insert into public.qdrant_search_sync_queue
       (content_id, revision, indexed_revision) values ($1, 1, 1)`,
    [contentId],
  );
  await runBoundaryEffect(
    search.syncPoints([
      {
        id: randomUUID(),
        text: "Loops learn.",
        payload: {
          content_id: contentId,
          chunk_type: "text",
          revision: 1,
          user_ids: [],
        },
      },
    ]),
  );

  const save = (qdrantUrl: string) => {
    process.env.QDRANT_URL = qdrantUrl;
    const services = createTestBackendServices();
    if (pdf) {
      services.pdfIngestionRunner.initializePdfSource = pdf.initialize;
    }
    const deps = {
      ...setupDatabaseDeps({ services }),
      userId: reader.id,
      invokeRegisteredFunction: (name: string, input: AutoTagContentInput) => {
        expect(name).toBe("auto-tag-content");
        return autoTagContent(input, deps);
      },
    } as unknown as FunctionHandlerDeps;
    return saveContentEntity(
      {
        data: content,
        skipFetchHydration: !pdf,
        pdfSourceStorage: pdf?.sourceStorage,
        skipBilling: true,
      } as never,
      deps,
    );
  };
  const readState = async () => {
    const { rows } = await backend.db.query(
      `select
         (select count(*)::int from public.user_content_entities
           where user_id = $1 and content_id = $2) as saved,
         (select indexed_revision = revision
            from public.qdrant_search_sync_queue
           where content_id = $2) as "isSearchCurrent",
         (select json_agg(json_build_object(
             'overall', overall_status, 'indexing', indexing_status,
             'tagging', auto_tagging_status, 'failed', last_error_stage, 'error', indexing_error)
             order by created_at)
            from public.content_processing_requests
           where user_id = $1) as requests`,
      [reader.id, contentId],
    );
    const found = await backend.qdrantPoints({
      must: [
        { key: "content_id", match: { value: contentId } },
        { key: "user_ids", match: { any: [reader.id] } },
      ],
    });
    return { ...rows[0], found: found.length };
  };
  return { backend, contentId, reader, readState, save };
}

test("a save that search missed ends its other steps, fails and is complete after a repeat", async () => {
  const { backend, readState, save } = await setUpIndexedContent("instagram");

  await expect(save(CLOSED_PORT)).rejects.toThrow("fetch failed");
  const missed = {
    overall: "failed",
    indexing: "failed",
    tagging: "skipped",
    failed: "indexing",
    error: "fetch failed",
  };
  expect(await readState()).toEqual({
    saved: 1,
    isSearchCurrent: false,
    requests: [missed],
    found: 0,
  });

  // The clients repeat a rejected save. Nothing else repeats the search update.
  await save(backend.stack.qdrantUrl);
  expect(await readState()).toEqual({
    saved: 1,
    isSearchCurrent: true,
    requests: [
      missed,
      {
        overall: "completed",
        indexing: "skipped",
        tagging: "skipped",
        failed: null,
        error: null,
      },
    ],
    found: 1,
  });
}, 60_000);

test.each(["instagram", "pdf"] as const)(
  "%s content that search missed still gets the tags of its rules",
  async (type) => {
    const { backend, contentId, reader, readState, save } =
      await setUpIndexedContent(type);
    const rules = createAiPromptRulesKit(backend);
    const tagId = await rules.createTag(reader, "Saved");
    await rules.createRule(reader, {
      add_tag_ids: [tagId],
      condition_expression: { type: "contentType", contentType: type },
    });

    await expect(save(CLOSED_PORT)).rejects.toThrow("fetch failed");

    await backend.waitFor(
      async () => (await rules.contentTags(reader, contentId)).length > 0,
      { description: "the tag of the rule", timeoutMs: 20_000 },
    );
    expect(await rules.contentTags(reader, contentId)).toMatchObject([
      { tag_id: tagId },
    ]);
    expect(await readState()).toMatchObject({
      saved: 1,
      isSearchCurrent: false,
      requests: [
        { overall: "failed", indexing: "failed", error: "fetch failed" },
      ],
      found: 0,
    });
  },
  60_000,
);

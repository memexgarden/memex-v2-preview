import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { invokeDirectFunction } from "../../core/live/direct-invoke";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { createObjectStorageAccess } from "../../core/live/object-storage";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { PdfIngestionLogic } from "../../pdf-ingestion/logic/pdf-ingestion-logic";
import { PdfNativeDocumentService } from "../../pdf-ingestion/services/pdf-native-document-service";
import type { PdfIngestionInitializeInput } from "../../pdf-ingestion/types";
import { PdfIngestionStorage } from "../../pdf-ingestion/storage/pdf-ingestion-storage";
import { TestPdfIngestionStorage } from "../../pdf-ingestion/storage/test-pdf-ingestion-storage";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
} from "../../pdf-ingestion/utils/test-pdf-ingestion-deps";
import { loadRedditFixture } from "../../reddit/testing/fixtures";
import {
  mapReddit3PostToEntity,
  parseReddit3RateLimitInfo,
} from "../../reddit/utils/reddit-post-mapping";

const recorded = loadRedditFixture();
/** A paper of the demo library. Its file has an empty title. */
const untitledPdf = readFileSync(
  path.resolve(
    __dirname,
    "../../../../database/seed/object-storage/pdf-assets/5cba60e9-fe94-54cb-8008-9b82b6f23311/source.pdf",
  ),
);
const shareUrl = "https://www.reddit.com/r/Supplements/s/abc123";

/** The real functions and database. Only Reddit, the model and the reading of PDF pages are replaced. */
async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const logger = new MemoryLoggerService();
  const services = createTestBackendServices({
    overrides: {
      // No recording of the redirect or of the model's answer exists.
      reddit: {
        shareUrlRedirects: { [shareUrl]: recorded.postUrl },
        fetchPostByUrl: async () => ({
          body: recorded.rawBody,
          entity: mapReddit3PostToEntity(recorded.rawBody),
          rateLimit: parseReddit3RateLimitInfo(
            new Headers(recorded.rateLimitHeaders),
          ),
        }),
      },
      openRouter: { chatResponse: { content: "Description: supplements" } },
    },
  });
  services.logger = logger;

  const connect = (send: typeof fetch): FunctionHandlerDeps => ({
    ...setupDatabaseDeps({ services, fetch: send }),
    request: new Request(backend.stack.apiUrl, { method: "POST" }),
    userId: user.id,
    getApiUrl: () => backend.stack.apiUrl,
    invokeRegisteredFunction: (name, input) =>
      invokeDirectFunction(
        name as "get-content",
        input as never,
        name === "get-agent-reference-context" ? readDeps : deps,
      ),
  });
  const deps = connect((input, init) => fetch(input, init));
  let readDeps = deps;
  return {
    backend,
    user,
    services,
    refuseReadsAfterSave: () => {
      readDeps = connect(async () =>
        Response.json({ message: "The database is away" }, { status: 500 }),
      );
    },
    save: (url: string) =>
      invokeDirectFunction("get-content", { url, mode: "save" }, deps),
  };
}

it("returns the content of a link that redirects", async () => {
  const { save } = await setup();

  expect(await save(shareUrl)).toMatchObject({
    mode: "save",
    sources: [{ url: expect.stringContaining("/comments/1n7e3n9/") }],
  });
}, 60_000);

it("fails when the content of a saved link cannot be read", async () => {
  const { save, refuseReadsAfterSave } = await setup();
  refuseReadsAfterSave();

  await expect(save(shareUrl)).rejects.toMatchObject({
    message: "The database is away",
  });
}, 60_000);

it("still accepts an image without a description", async () => {
  const { save } = await setup();
  const url = `https://example.com/${randomUUID()}.png`;

  expect(await save(url)).toMatchObject({ mode: "save", sources: [{ url }] });
}, 60_000);

it("returns a saved PDF without a title and text as empty", async () => {
  const { backend, user, services, save } = await setup();
  const logger = createLogRecorder();
  const { deps, sourceResponses } = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  const { db } = setupDatabaseDeps({ services });
  deps.storage = {
    pdfIngestion: new PdfIngestionStorage({
      db,
      objectStorage: createObjectStorageAccess({ logger, fetch }).objectStorage,
    }),
  };
  const pdfIngestion = new PdfIngestionLogic(deps);
  const initialize = (payload: PdfIngestionInitializeInput) =>
    runBoundaryEffect(
      pdfIngestion.initializePdfSource({
        payload,
        // The worker that reads the pages is outside this test.
        startIngestion: () => {},
      }),
    );
  services.pdfIngestionRunner.initializePdfSource = initialize;
  // Bytes after the end of the file make this PDF new to the database.
  const bytes = Buffer.concat([
    untitledPdf,
    Buffer.from(`\n% ${randomUUID()}`),
  ]);
  const url = "https://example.com/source.pdf";
  sourceResponses.set(url, {
    status: 200,
    contentType: "application/pdf",
    bytes,
  });

  // A save by address takes the title from the address, an upload may give none.
  const { contentEntityId } = await initialize({
    userId: user.id,
    sourceUrl: url,
    metadata: {},
  });
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [contentEntityId],
    );
  });

  const saved = await save(url);

  expect(saved).toEqual({
    mode: "save",
    contentEntityId,
    sources: [],
    annotations: [],
  });
}, 60_000);

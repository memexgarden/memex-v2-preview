import { Effect } from "effect";
import { vi } from "vitest";
import { openTestDatabase } from "../../../../../testing/e2e/pglite/database";
import type { BackendSentryCaptureOptions } from "../../error-handling/types";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { TestMigrationBackend } from "./test-migration-backend";
import type { TestRow } from "./test-migration-database-functions";

export const TEST_USER_ID = "3bc8aa7e-34fd-447f-8379-c135fb88c07b";
export const TEST_RUN_ID = "79b80147-1fab-4a83-8438-bce173ec869f";
/** The IDs that the ID policy gives the pages of the fixture library. */
export const WEB_CONTENT_ID = "ed7e86b9-2367-52c3-9977-68be8800daa0";
export const VIDEO_CONTENT_ID = "c3ca2408-49d6-5bdb-a32f-978c22142dec";
export const PDF_CONTENT_ID = "19d0f8ca-b4d2-5da4-96c7-0d58d43cf038";
export const RUN_STOPPED_LOG = "stopped a run that was paused or ended";
export const MISSING_IMAGE_URL =
  "https://cloudfare-memex.memex.workers.dev/images/get?id=imageMissing";

const CREATED_AT = 1_700_000_000_000;
const ROW_CREATED_AT = "2024-01-01T00:00:00.000Z";
const VIDEO_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const PDF_FINGERPRINT = "a".repeat(32);
const PAGE_HTML = `<html><head><title>Memex</title></head><body><article><h1>Memex</h1><p>${"Memex saves pages, notes and highlights. ".repeat(30)}</p></article></body></html>`;
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const WEBP = Buffer.from(
  "524946461a000000574542505650384c0d0000002f0000001007101111888808",
  "hex",
);

function reply(value: unknown) {
  return () => ({ body: JSON.stringify(value) });
}

/** A V1 library: a page, a video, a stored PDF, and records without a target. */
export function addLibraryDocuments(backend: TestMigrationBackend): void {
  const addPage = (id: string, url: string, title: string, age: number) => {
    backend.addDocument("personalContentMetadata", id, {
      canonicalUrl: url,
      title,
      createdWhen: CREATED_AT + age,
    });
    backend.addDocument("personalContentLocator", `locator-${id}`, {
      personalContentMetadata: id,
      location: url,
      primary: true,
      locationType: "remote",
      locationScheme: "normalized-url-v1",
    });
  };
  addPage("web", "https://memex.garden/", "Memex", 0);
  addPage("video", VIDEO_URL, "Video", 100_000);
  addPage("web-again", "https://memex.garden/", "Memex later", 200_000);
  backend.addDocument("personalContentMetadata", "pdf", {
    title: "Paper",
    createdWhen: CREATED_AT + 300_000,
  });
  backend.addDocument("personalContentLocator", "locator-pdf", {
    personalContentMetadata: "pdf",
    format: "pdf",
    fingerprint: PDF_FINGERPRINT,
    location: "upload-1",
    locationScheme: "upload-storage-v1",
    originalLocation: "file:///paper.pdf",
  });
  backend.addDocument("personalContentMetadata", "no-url", {
    createdWhen: CREATED_AT,
  });

  backend.addDocument("personalTag", "tag", {
    name: "Research",
    createdWhen: CREATED_AT,
  });
  backend.addDocument("personalTag", "tag-without-name", {
    createdWhen: CREATED_AT,
  });
  // V1 keeps a tag and a list with the same name apart. V2 has one tag.
  backend.addDocument("personalList", "same-name", {
    name: "research",
    createdWhen: CREATED_AT,
  });
  backend.addDocument("personalList", "reading", {
    name: "Reading",
    createdWhen: CREATED_AT,
  });
  for (const [index, personalContentMetadata] of ["video", "gone"].entries())
    backend.addDocument("personalListEntry", `entry-${index}`, {
      personalContentMetadata,
      personalList: "reading",
    });
  for (const [index, [personalTag, collection, objectId]] of [
    ["tag", "personalAnnotation", "highlight"],
    ["tag", "personalAnnotation", "empty"],
    ["tag", "personalContentMetadata", "web"],
    ["tag", "personalContentMetadata", "no-url"],
    ["gone", "personalContentMetadata", "web"],
  ].entries())
    backend.addDocument("personalTagConnection", `connection-${index}`, {
      personalTag,
      collection,
      objectId,
    });
  for (const personalAnnotation of ["screenshot", "empty"])
    backend.addDocument("personalAnnotationListEntry", personalAnnotation, {
      personalAnnotation,
      personalList: "same-name",
    });

  const annotations: Array<[id: string, page: string, comment: string]> = [
    ["highlight", "web", "<p>Note</p>"],
    [
      "screenshot",
      "video",
      `<p>Shot</p><p><a href="${VIDEO_URL}&t=42">0:42</a><img src="imagePng"></p>`,
    ],
    ["drawing", "video", '<p>Drawing</p><img src="imageSvg">'],
    ["broken-image", "web", '<p>Broken</p><img src="imageMissing">'],
    ["empty", "web", "<p> </p>"],
    ["orphan", "gone", "<p>Lost</p>"],
  ];
  for (const [id, personalContentMetadata, comment] of annotations)
    backend.addDocument("personalAnnotation", id, {
      personalContentMetadata,
      comment,
      ...(id === "highlight" ? { body: "<p>Highlight</p>" } : {}),
      createdWhen: CREATED_AT,
    });
  backend.addDocument("personalAnnotationSelector", "selector", {
    personalAnnotation: "highlight",
    selector: JSON.stringify({
      quote: "Highlight",
      descriptor: {
        strategy: "hyp-anchoring",
        content: [
          {
            type: "TextQuoteSelector",
            exact: "Highlight",
            prefix: "before",
            suffix: "after",
          },
          { type: "TextPositionSelector", start: 1, end: 10 },
        ],
      },
    }),
  });
  backend.addDocument("personalAnnotationSelector", "selector-empty", {
    personalAnnotation: "empty",
    selector: "not JSON",
  });
}

function saveToLibrary(
  backend: TestMigrationBackend,
  id: string,
  type: string,
  metadata: TestRow = {},
): void {
  backend.rows("content_entities").push({
    id,
    type,
    metadata,
    user_id: TEST_USER_ID,
    created_at: ROW_CREATED_AT,
  });
  backend.rows("user_content_entities").push({
    id,
    user_id: TEST_USER_ID,
    content_id: id,
    created_at: ROW_CREATED_AT,
  });
}

/** Answers the outside services that a save calls. */
function addProviderRoutes(backend: TestMigrationBackend): void {
  const { routes } = backend;
  const imageUrl = MISSING_IMAGE_URL.replace(/imageMissing$/, "");
  routes.set("https://firebasestorage.googleapis.com/", () => ({
    body: PAGE_HTML,
    type: "text/html",
  }));
  routes.set(`${imageUrl}imagePng`, () => ({ body: PNG, type: "image/png" }));
  routes.set(`${imageUrl}imageSvg`, () => ({
    body: "<svg/>",
    type: "image/svg+xml",
  }));
  routes.set(MISSING_IMAGE_URL, () => ({ status: 404 }));
  routes.set("https://media.test/convert-image-to-webp", () => ({
    body: WEBP,
    type: "image/webp",
  }));
  routes.set(
    "https://us-central1-worldbrain-1057.cloudfunctions.net/pdfUploads-requestDownload",
    reply({ result: { token: "download" } }),
  );
  routes.set("https://pdf.test/retrieve-pdf", () => ({ body: "%PDF-1.4" }));
  routes.set("https://memex.garden/", () => ({
    body: PAGE_HTML,
    type: "text/html",
  }));
  routes.set(
    "http://127.0.0.1:54321/api/v1/storage/",
    reply({ Key: "key", Id: "id", path: "path" }),
  );
  routes.set(
    "https://qdrant.test/",
    reply({ status: "ok", time: 0, result: { status: "completed" } }),
  );
  routes.set("http://127.0.0.1:8082/pdf/initialize", () => {
    if (!backend.rows("content_entities").some((row) => row.type === "pdf"))
      saveToLibrary(backend, PDF_CONTENT_ID, "pdf");
    return reply({
      ok: true,
      result: {
        entity: {
          id: PDF_CONTENT_ID,
          type: "pdf",
          title: "Paper",
          external_id: PDF_FINGERPRINT,
        },
        contentEntityId: PDF_CONTENT_ID,
        fingerprint: PDF_FINGERPRINT,
        isNew: true,
      },
    })();
  });
  const rejected = {
    still_loading: 0,
    blocked: 0,
    paywalled: 0,
    wrong_page: 0,
    uncertain: 0,
  };
  routes.set(
    "https://openrouter.ai/",
    reply({
      id: "decision",
      model: "jev-latest",
      usage: { prompt_tokens: 1, completion_tokens: 1 },
      answers: {
        content: {
          type: "choice",
          choice: "usable",
          confidence: 1,
          probabilities: { usable: 1, ...rejected },
        },
      },
    }),
  );
}

/** Marks every staged page as saved, as the content queue does. */
export function finishContentQueue(backend: TestMigrationBackend): void {
  for (const row of backend.rows("content_processing_requests"))
    if (row.migration_item_kind === "content")
      Object.assign(row, {
        overall_status: "completed",
        content_entity_id: row.migration_item_id,
      });
  saveToLibrary(backend, WEB_CONTENT_ID, "web", {
    url: "https://memex.garden/",
  });
  saveToLibrary(backend, VIDEO_CONTENT_ID, "youtube", { url: VIDEO_URL });
}

/**
 * Logs that the tests expect. The first ones come from the save pipeline: the
 * fixture has no provider for transcripts, summaries and search indexing,
 * which the worker does not own.
 */
const EXPECTED_LOGS = [
  "Error fetching transcript",
  "https://www.memex.garden/",
  "Failed to summarize text for indexing",
  "Failed to generate default summary",
  "Internal function invocation failed",
  "background task failed",
  "Auto-tagging failed without blocking",
  "enrich-content invocation failed",
  "Failed to analyze YouTube screenshot",
  RUN_STOPPED_LOG,
  "stopped before all items were stored",
];

/** Records the expected logs. Another log still fails the test. */
function recordExpectedLogs(): string[] {
  const logs: string[] = [];
  for (const method of ["error", "warn"] as const) {
    const original = console[method];
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      const message = args.map(String).join(" ");
      if (EXPECTED_LOGS.some((log) => message.includes(log)))
        logs.push(message);
      else original(...args);
    });
  }
  return logs;
}

/** Waits for the saves that go on after the worker returns. */
export async function waitForQuietBackend(
  backend: TestMigrationBackend,
): Promise<void> {
  for (let quiet = 0, seen = -1; quiet < 2;) {
    quiet = seen === backend.requests.length ? quiet + 1 : 0;
    seen = backend.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** The locks of the saves are on a session of a real, empty database. */
function createWorkOwnership(): PostgresWorkOwnershipService {
  return new PostgresWorkOwnershipService({
    createClient: async () => {
      const connection = await openTestDatabase();
      const end = () => {
        endLockSession = undefined;
        return connection.close();
      };
      endLockSession = end;
      return {
        on: () => undefined,
        connect: async () => undefined,
        query: (sql, values = []) => connection.driver.query(sql, values),
        end,
      };
    },
    onError: (error) => {
      throw error;
    },
  });
}

let endLockSession: (() => Promise<void>) | undefined;
let activeBackend: TestMigrationBackend | undefined;

/**
 * Ends the saves of the last worker. The fake fetch stays, so that a late
 * retry of the save pipeline can never reach the network.
 */
export async function stopTestMigrationWorker(): Promise<void> {
  if (activeBackend) await waitForQuietBackend(activeBackend);
  activeBackend = undefined;
  await endLockSession?.();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
}

/** An in-memory backend with the fixture library, and the worker's options. */
export function createTestMigration(run: TestRow = {}) {
  for (const [name, value] of Object.entries({
    MEMEX_SERVICE_ROLE_KEY: "service",
    MEMEX_STORAGE_KEY: "storage",
    MEMEX_API_URL: "http://127.0.0.1:54321",
    LOCAL_MEMEX_URL: "",
    QDRANT_URL: "https://qdrant.test",
    QDRANT_API_KEY: "qdrant",
    MEDIA_TRANSCRIPTION_WORKER_URL: "https://media.test",
    MEDIA_TRANSCRIPTION_SERVICE_TOKEN: "media",
  }))
    vi.stubEnv(name, value);
  const logs = recordExpectedLogs();
  const backend = new TestMigrationBackend();
  activeBackend = backend;
  const fetch: typeof globalThis.fetch = (input, init) =>
    backend.transport(input, init);
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal(Symbol.for("memex.workOwnership"), createWorkOwnership());
  addProviderRoutes(backend);
  addLibraryDocuments(backend);
  const row: TestRow = {
    id: TEST_RUN_ID,
    legacy_firebase_uid: "legacy",
    destination_user_id: TEST_USER_ID,
    consecutive_failures: 0,
    status: "running",
    stage: "paused",
    started_at: null,
    updated_at: new Date().toISOString(),
    ...run,
  };
  backend.rows("user_data_migration_runs").push(row);
  const captured: Array<{ message: string; context: string }> = [];
  const workerOptions = {
    pdfSourceStorageBucket: "pdf-assets",
    serviceAccountJson: backend.serviceAccountJson,
    v1FirebaseApiKey: "firebase",
    v1PdfStorageWorkerUrl: "https://pdf.test/",
    backendSentry: {
      captureException(error: unknown, options: BackendSentryCaptureOptions) {
        captured.push({
          message: error instanceof Error ? error.message : String(error),
          context: options.context,
        });
      },
      captureExceptionAndFlush: () => Effect.succeed(true),
    },
  };
  return { backend, workerOptions, run: row, captured, logs };
}

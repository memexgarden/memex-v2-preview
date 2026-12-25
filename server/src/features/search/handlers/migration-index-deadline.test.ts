import { Effect } from "effect";
import { App } from "@supabase/lite";
import { createClient } from "@supabase/supabase-js";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import {
  createDatabaseTemplate,
  openTestDatabase,
} from "../../../../../testing/e2e/pglite/database";
import type { BackendDatabase } from "../../core/database/database";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createBackendStorage } from "../../core/live/backend-storage";
import { createFakeBackend } from "../../core/live/test-fake-backend";
import { attempt } from "../../core/utils/attempt";

type MigrationState = {
  migratedCounts: Record<string, number>;
  warnings: Array<{ code: string; message: string; details?: unknown }>;
  cursors: Record<string, unknown>;
};
type MigrationStep = {
  stepIndexingPhase(
    deps: unknown,
    state: MigrationState,
    userId: string,
    pageSize: number,
  ): Promise<void>;
  createInitialState(input: Record<string, unknown>): MigrationState;
  INDEXING_ENTITY_TIMEOUT_MS: number;
};

// The test type check cannot read the `.ts` import paths of server/functions.
const loadStep = async (file: string): Promise<Partial<MigrationStep>> =>
  import(`../../../../functions/migrate-user-data/${file}.ts`);
const { stepIndexingPhase, createInitialState, INDEXING_ENTITY_TIMEOUT_MS } = {
  ...(await loadStep("step-indexing")),
  ...(await loadStep("migration-state")),
  ...(await loadStep("migration-constants")),
} as MigrationStep;

const ORIGIN = "http://127.0.0.1:54321";
const SECRET_KEY = `sb_secret_${crypto.randomUUID().replaceAll("-", "")}`;
const DEADLINE_MESSAGE = `Indexing timed out after ${INDEXING_ENTITY_TIMEOUT_MS}ms`;
const CHUNK_WRITE = "persist_content_index_chunk_batch";

let connection: Awaited<ReturnType<typeof openTestDatabase>>;
let app: App;

beforeAll(async () => {
  connection = await openTestDatabase(await createDatabaseTemplate());
  app = new App({
    connection,
    auth: {
      enabled: true,
      jwt_secret: crypto.randomUUID() + crypto.randomUUID(),
      publishable_key: "sb_publishable_memex_pglite",
      secret_key: SECRET_KEY,
      site_url: ORIGIN,
      email: { enable_confirmations: false },
    },
    options: { server: { disableFallback: true } },
  });
  await app.init();
}, 60_000);

afterAll(async () => {
  await connection?.close();
});

/** Adds two PostgREST features that the in-process server does not have. */
async function answerAsPostgrest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const select = url.searchParams.get("select") ?? "";
  // PostgREST follows the only direct foreign key. This server also counts
  // join tables, so name the key for it.
  url.searchParams.set(
    "select",
    select
      .replace("content_entities!inner", "content_entities!content_id!inner")
      .replace("text:chunk_text", "text"),
  );
  if (!select) url.searchParams.delete("select");
  const response = await app.fetch(new Request(url, request));
  if (!select.includes("text:chunk_text") || !response.ok) return response;
  // `chunk_text` is a computed column, so read it from its SQL function.
  const rows = (await response.json()) as Array<{ id: string }>;
  const { rows: texts } = await connection.driver.query<{
    id: string;
    text: string;
  }>(
    "select c.id, public.chunk_text(c) as text from public.content_search_chunks c where c.id = any($1::uuid[])",
    [rows.map((row) => row.id)],
  );
  const textById = new Map(texts.map((row) => [row.id, row.text]));
  return Response.json(
    rows.map((row) => ({ ...row, text: textById.get(row.id) })),
  );
}

/** A user with one saved page. Storage, workflows and database schema are real. */
async function createLibrary() {
  const sql = connection.driver;
  const userId = crypto.randomUUID();
  const url = `https://en.wikipedia.org/wiki/Sourdough?copy=${userId}`;
  await sql.query(
    'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1, $2, $2, true)',
    [userId, `${userId}@example.com`],
  );
  await sql.query(
    "insert into public.user_profiles (id, email) values ($1, $2) on conflict (id) do nothing",
    [userId, `${userId}@example.com`],
  );
  const { rows } = await sql.query<{ id: string }>(
    `insert into public.content_entities (type, external_id, lifecycle_status, metadata)
     values ('web', $1, 'enrichment-done', jsonb_build_object(
       'url', $1::text, 'title', 'Sourdough',
       'summary', 'Sourdough is bread made by fermentation.')) returning id`,
    [url],
  );
  const pageId = rows[0].id;
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'web')",
    [userId, pageId],
  );

  const requests: string[] = [];
  let held: { name: string; reached(): void; gate: Promise<void> } | undefined;
  const pass = async (name: string) => {
    requests.push(name);
    if (held?.name !== name) return;
    const { reached, gate } = held;
    held = undefined;
    reached();
    await gate;
  };
  const holdNext = (name: string) => {
    const reached = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    held = { name, reached: reached.resolve, gate: gate.promise };
    return { reached: reached.promise, release: gate.resolve };
  };
  const db = createClient<BackendDatabase>(ORIGIN, SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const response = await answerAsPostgrest(new Request(input, init));
        await pass(new URL(String(input)).pathname.split("/").at(-1)!);
        return response;
      },
    },
  }) as unknown as FunctionHandlerDeps["db"];
  const storage = createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: () => Date.now(),
    objectStorage: {} as Parameters<
      typeof createBackendStorage
    >[0]["objectStorage"],
    openObjectReads: () => {
      throw new Error("The test reads no stored object");
    },
    xSync: {} as Parameters<typeof createBackendStorage>[0]["xSync"],
    searchQdrant: {
      syncPoints: () => attempt(() => pass("search index")),
      updateDenseVectors: () => Effect.succeed([]),
      deleteContentPoints: () => Effect.void,
    } as unknown as FunctionHandlerDeps["storage"]["searchQdrant"],
  });
  // Only the outside services are test doubles.
  const backend = createFakeBackend({
    storage: { ...storage },
    services: {
      openRouter: {
        supportsEmbeddings: async () => true,
        supportsEmbeddingsEffect: undefined,
        generateEmbedding: async () => {
          await pass("embedding");
          return [0.1];
        },
      },
      logger: { error: () => undefined, warn: () => undefined },
      backendSentry: { captureException: () => undefined },
    },
  });
  const services: FunctionHandlerDeps["services"] = Object.create(
    backend.deps.services,
    { contentEmbeddingConcurrency: { value: 1 } },
  );
  const deps = backend.request({
    db,
    services,
    userId,
    isServiceRequest: true,
  });
  const migrate = () => {
    const state = createInitialState({
      legacyFirebaseUid: "legacy-user",
      source: "firebase-production",
      dryRun: false,
      skipIndexing: false,
      skipEmbeddings: false,
      mode: "full",
    });
    return { state, step: stepIndexingPhase(deps, state, userId, 10) };
  };
  const readPage = async () => {
    const page = await sql.query<{ lifecycle_status: string }>(
      "select lifecycle_status from public.content_entities where id = $1",
      [pageId],
    );
    const chunks = await sql.query<{ embedding_status: string }>(
      `select distinct embedding_status || coalesce(': ' || embedding_last_error, '') as embedding_status
       from public.content_search_chunks where content_entity_id = $1`,
      [pageId],
    );
    const failures = await sql.query<{ failure_message: string }>(
      "select failure_message from public.user_failed_url_inbox where normalized_url like $1",
      [`%${userId}%`],
    );
    return {
      status: page.rows[0].lifecycle_status,
      chunks: chunks.rows.map((row) => row.embedding_status),
      failures: failures.rows.map((row) => row.failure_message),
    };
  };
  return {
    requests,
    holdNext,
    migrate,
    readPage,
    migratePastDeadline: async (name: string) => {
      const call = holdNext(name);
      const { state, step } = migrate();
      await call.reached;
      await vi.advanceTimersByTimeAsync(INDEXING_ENTITY_TIMEOUT_MS);
      await step;
      expect(state.migratedCounts.indexed_entities).toBe(0);
      expect(state.warnings).toEqual([
        {
          code: "INDEXING_FAILED",
          message: `Failed to index entity ${pageId}: ${DEADLINE_MESSAGE}`,
          details: { entityId: pageId, type: "web" },
        },
      ]);
      const atDeadline = structuredClone(state);
      requests.length = 0;
      call.release();
      return { expectStateUnchanged: () => expect(state).toEqual(atDeadline) };
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("an entity that is indexed in time counts and leaves no timer", async () => {
  const library = await createLibrary();
  const started = vi.spyOn(globalThis, "setTimeout");
  const cleared = vi.spyOn(globalThis, "clearTimeout");

  const { state, step } = library.migrate();
  await step;

  expect(state.migratedCounts.indexed_entities).toBe(1);
  expect(state.warnings).toEqual([]);
  expect(await library.readPage()).toEqual({
    status: "indexing-done",
    chunks: ["completed"],
    failures: [],
  });
  const deadlines = started.mock.results.filter(
    (_, index) => started.mock.calls[index]?.[1] === INDEXING_ENTITY_TIMEOUT_MS,
  );
  expect(deadlines).toHaveLength(1);
  expect(cleared).toHaveBeenCalledWith(deadlines[0].value);
});

test("the deadline stops indexing before the first index write", async () => {
  const library = await createLibrary();

  const late = await library.migratePastDeadline("content_entities");
  await vi.waitFor(async () =>
    expect(await library.readPage()).toEqual({
      status: "enrichment-done",
      chunks: [],
      failures: [DEADLINE_MESSAGE],
    }),
  );

  expect(library.requests).not.toContain(CHUNK_WRITE);
  expect(library.requests).not.toContain("embedding");
  late.expectStateUnchanged();
});

test("an accepted chunk write reaches the search index, and the next run embeds it", async () => {
  const library = await createLibrary();

  const late = await library.migratePastDeadline(CHUNK_WRITE);
  await vi.waitFor(async () =>
    expect(await library.readPage()).toEqual({
      status: "enrichment-done",
      chunks: [`failed: ${DEADLINE_MESSAGE}`],
      failures: [DEADLINE_MESSAGE],
    }),
  );
  expect(library.requests).toContain("search index");
  expect(library.requests).not.toContain("embedding");
  late.expectStateUnchanged();

  const next = library.migrate();
  await next.step;

  expect(next.state.migratedCounts.indexed_entities).toBe(1);
  expect(await library.readPage()).toEqual({
    status: "indexing-done",
    chunks: ["completed"],
    failures: [],
  });
});

test("an embedding that was requested before the deadline is kept", async () => {
  const library = await createLibrary();

  const late = await library.migratePastDeadline("embedding");

  await vi.waitFor(async () =>
    expect((await library.readPage()).chunks).toContain("completed"),
  );
  late.expectStateUnchanged();
});

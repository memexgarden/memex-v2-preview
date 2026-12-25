import { randomUUID } from "node:crypto";
import { Clock, Duration, Effect } from "effect";
import { Client } from "pg";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createMemexV1MigrationWorker } from "../../core/live/create-memex-v1-migration-worker";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { createTestBackend } from "../../core/tests/api";
import { createStopPoint, describeRequest } from "../../core/tests/stop-point";
import {
  createTestMigration,
  stopTestMigrationWorker,
} from "./test-migration-worker";

const RUN_CONCURRENCY = 20;
const EMBEDDINGS_URL = "https://openrouter.ai/api/v1/embeddings";
const CREATED_AT = 1_700_000_000_000;
const SLOW_MACHINE_TIMEOUT_MS = 180_000;

afterEach(async () => {
  await stopTestMigrationWorker();
  vi.unstubAllGlobals();
});

/**
 * Makes the limits of a stop 20 times longer. The pages in progress go through
 * the pipeline together and end at almost the same time. A slow machine that
 * needs more than the few seconds of a real stop would finish none of them.
 */
function withLongLimits<A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> {
  return Effect.clockWith((clock) =>
    Effect.provideService(work, Clock.Clock, {
      currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
      currentTimeMillis: clock.currentTimeMillis,
      currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
      currentTimeNanos: clock.currentTimeNanos,
      monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: clock.monotonicTimeNanos,
      sleep: (duration) => clock.sleep(Duration.times(duration, 20)),
    }),
  );
}

/** Each start of the worker is a new process with a lock session of its own. */
function createLockSessions(connectionString: string) {
  let client: Client | undefined;
  const end = async () => {
    await client?.end();
    client = undefined;
  };
  const start = async () => {
    await end();
    Object.assign(globalThis, {
      [Symbol.for("memex.workOwnership")]: new PostgresWorkOwnershipService({
        createClient: async () => (client = new Client({ connectionString })),
        onError: (error) => {
          throw error;
        },
      }),
    });
  };
  return { start, end };
}

/**
 * A run of a new account with pages of its own on the test stack. The worker,
 * the save pipeline, the Storage classes and the database are real. The
 * recorded providers and the V1 library of the fixture answer the rest.
 */
async function queueLibrary(params: {
  pages: number;
  notes?: number;
  realLimits?: boolean;
}) {
  const stackBackend = await createTestBackend();
  onTestFinished(() => stackBackend.close());
  const { db, stack } = stackBackend;
  const user = await stackBackend.createUser();
  const stackFetch = globalThis.fetch;

  const { backend, workerOptions } = createTestMigration();
  pointBackendCodeAtNamespace(stackBackend);
  backend.documents.clear();
  const vector = JSON.stringify({
    data: [{ index: 0, embedding: Array.from({ length: 1536 }, () => 0.1) }],
    model: "google/gemini-embedding-2",
    usage: { prompt_tokens: 1, total_tokens: 1 },
  });
  // The first route that fits answers, so this one goes before the others.
  const routes = [...backend.routes];
  backend.routes.clear();
  backend.routes.set(EMBEDDINGS_URL, () => ({ body: vector }));
  for (const [prefix, route] of routes) backend.routes.set(prefix, route);
  // The pages have no icon.
  for (const origin of ["https://example.com/", "https://www.example.com/"])
    backend.routes.set(origin, () => ({ status: 404 }));
  const name = randomUUID();
  const urls = Array.from(
    { length: params.pages },
    (_, index) => `https://example.com/${name}/${index}`,
  );
  for (const [index, url] of urls.entries()) {
    backend.addDocument("personalContentMetadata", `${name}-${index}`, {
      canonicalUrl: url,
      title: `Page ${index}`,
      createdWhen: CREATED_AT + index,
    });
    backend.addDocument("personalContentLocator", `locator-${index}`, {
      personalContentMetadata: `${name}-${index}`,
      location: url,
      primary: true,
      locationType: "remote",
      locationScheme: "normalized-url-v1",
    });
  }
  for (let index = 0; index < (params.notes ?? 0); index += 1) {
    backend.addDocument("personalAnnotation", `${name}-note-${index}`, {
      personalContentMetadata: `${name}-0`,
      comment: `<p>Note ${index}</p>`,
      createdWhen: CREATED_AT,
    });
  }

  const stopPoint = createStopPoint();
  let hangingUrl: string | undefined;
  backend.transport = async (input, init) => {
    const request = describeRequest(input, init);
    await stopPoint.reach(request);
    if (
      hangingUrl &&
      request.startsWith("POST") &&
      request.includes("/content_entities") &&
      request.includes(`${hangingUrl}"`)
    )
      return new Promise<Response>(() => {});
    const isStack = [stack.apiUrl, stack.qdrantUrl].some((origin) =>
      request.includes(` ${origin}`),
    );
    const response = await (isStack ? stackFetch : backend.fetch)(input, init);
    await stopPoint.reach(`answer to ${request}`);
    return response;
  };

  const runId = randomUUID();
  await db.query(
    `insert into public.user_data_migration_runs
       (id, legacy_firebase_uid, destination_user_id) values ($1, $2, $3)`,
    [runId, name, user.id],
  );
  onTestFinished(async () => {
    await db.query(
      "delete from public.content_entities where metadata->>'url' = any($1)",
      [urls],
    );
  });
  const lockSessions = createLockSessions(stack.databaseUrl);
  onTestFinished(lockSessions.end);
  const importRun = (recovering: boolean) =>
    Effect.promise(lockSessions.start).pipe(
      Effect.andThen(() =>
        createMemexV1MigrationWorker(workerOptions).importRun(runId, {
          recovering,
        }),
      ),
    );
  return {
    run: (recovering = false) => {
      hangingUrl = undefined;
      return Effect.runPromise(importRun(recovering));
    },
    /** Stops the worker at the first request that contains each of the texts. */
    runUntil: (...texts: string[]) =>
      stopPoint.runUntil(
        params.realLimits ? importRun(false) : withLongLimits(importRun(false)),
        (point) => texts.every((text) => point.includes(text)),
      ),
    /** Gives no answer to the save of one page, until the next start. */
    hang: (page: number) => {
      hangingUrl = urls[page];
    },
    /** The items of one kind, as the next start finds them. */
    async items(kind: "content" | "annotation") {
      const { rows } = await db.query<{ status: string; finished: boolean }>(
        `select overall_status as status,
                migration_completed_at is not null as finished
           from public.content_processing_requests
          where migration_run_id = $1 and migration_item_kind = $2
          order by created_at, id`,
        [runId, kind],
      );
      return {
        finished: rows.filter(({ finished }) => finished).length,
        untouched: rows.filter(({ status }) => status === "queued").length,
        total: rows.length,
      };
    },
    async status() {
      const { rows } = await db.query(
        `select status, failure_metadata->'item_failures'->'total' as failed
           from public.user_data_migration_runs where id = $1`,
        [runId],
      );
      return rows[0];
    },
  };
}

it(
  "finishes the pages in progress at a stop and starts no other page",
  async () => {
    const library = await queueLibrary({ pages: RUN_CONCURRENCY + 2 });

    await library.runUntil("answer to POST", "content_entities");

    expect(await library.items("content")).toEqual({
      finished: RUN_CONCURRENCY,
      untouched: 2,
      total: RUN_CONCURRENCY + 2,
    });

    expect(await library.run(true)).toBe("completed");
    // No page has a second request, so none was saved again.
    expect(await library.items("content")).toEqual({
      finished: RUN_CONCURRENCY + 2,
      untouched: 0,
      total: RUN_CONCURRENCY + 2,
    });
    expect(await library.status()).toEqual({ status: "completed", failed: 0 });
  },
  SLOW_MACHINE_TIMEOUT_MS,
);

it("stores the finished pages although another page is late", async () => {
  const library = await queueLibrary({ pages: 3, realLimits: true });
  library.hang(0);

  const startedAt = Date.now();
  await library.runUntil("answer to POST", "content_entities");

  // The launcher kills the process 10 seconds after the stop signal.
  expect(Date.now() - startedAt).toBeLessThan(9_000);
  expect(await library.items("content")).toMatchObject({ finished: 2 });

  expect(await library.run(true)).toBe("completed");
  expect(await library.items("content")).toMatchObject({ finished: 3 });
}, 30_000);

it(
  "finishes the annotations in progress at a stop",
  async () => {
    const library = await queueLibrary({ pages: 1, notes: 3 });

    await library.runUntil("answer to POST", "save_annotation", "Note 0");

    expect(await library.items("annotation")).toEqual({
      finished: 3,
      untouched: 0,
      total: 3,
    });
    expect(await library.run(true)).toBe("completed");
    expect(await library.items("annotation")).toMatchObject({ total: 3 });
  },
  SLOW_MACHINE_TIMEOUT_MS,
);

import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { Client } from "pg";
import { beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { enqueueAutoTaggingBackfill } from "../handlers/enqueue-auto-tagging-backfill";
import { AutoTaggingBackfillLogic } from "../logic/auto-tagging-backfill-logic";
import {
  createAiPromptRulesKit,
  pointBackendCodeAtNamespace,
  ScriptedProviderRuntimeService,
} from "../testing/test-ai-prompt-rules";

const REQUESTS = "/content_processing_requests";

let backend: TestBackend;
let kit: ReturnType<typeof createAiPromptRulesKit>;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  kit = createAiPromptRulesKit(backend);
  return () => backend.close();
});

/** Each process has a database session of its own. */
function createProcess(databaseUrl = backend.stack.databaseUrl) {
  const name = `queue-test-${randomUUID()}`;
  const workOwnership = new PostgresWorkOwnershipService({
    createClient: async () =>
      new Client({ connectionString: databaseUrl, application_name: name }),
    onError: () => {},
    idleCloseMs: 0,
  });
  return { name, workOwnership };
}

async function setUp(pageTitles: string[]) {
  const user = await backend.createUser({ initialize: false });
  const pageIds: string[] = [];
  for (const title of pageTitles) pageIds.push(await kit.addPage(user, title));
  const tagId = await kit.createTag(user, "Bread baking");
  const ruleId = await kit.createRule(user, {
    add_tag_ids: [tagId],
    ai_prompt: "Pages about baking bread",
  });
  const providerRuntime = new ScriptedProviderRuntimeService((tasks) => ({
    type: "results",
    results: tasks.map(() => ({ confidence: 90, reason: "About bread." })),
  }));
  const open = ({
    process = createProcess(),
    fetch,
  }: {
    process?: ReturnType<typeof createProcess>;
    fetch?: typeof globalThis.fetch;
  } = {}) => {
    const caller = kit.inProcessDeps({ user, providerRuntime, fetch });
    caller.deps.services.workOwnership = process.workOwnership;
    return {
      ...caller,
      start: (contentEntityIds = pageIds) =>
        enqueueAutoTaggingBackfill(
          {
            rule_id: ruleId,
            target: {
              type: "content_entities",
              content_entity_ids: contentEntityIds,
            },
          },
          caller.deps,
        ),
      /** Does the work of the background workers for each accepted start. */
      runStarted: () =>
        Promise.all(
          caller.backfillRunner.triggers.map(({ batchId }) =>
            Effect.runPromise(
              new AutoTaggingBackfillLogic({
                functionDeps: caller.deps,
                concurrency: 1,
              }).processBackfill({ batchId, recovery: false }),
            ),
          ),
        ),
    };
  };
  return { user, pageIds, tagId, ruleId, providerRuntime, open };
}

const databaseError = (message: string) =>
  Response.json({ message, code: "XX000" }, { status: 400 });

it.each([
  {
    name: "two processes",
    createProcesses: () => [createProcess(), createProcess()],
  },
  {
    name: "one process",
    createProcesses: () => {
      const process = createProcess();
      return [process, process];
    },
  },
])(
  "queues and tags a page once when $name start the same backfill together",
  async ({ createProcesses }) => {
    const { user, pageIds, tagId, providerRuntime, open } = await setUp([
      "Sourdough",
    ]);
    const bothRead = Promise.withResolvers<void>();
    let reads = 0;
    const callers = createProcesses().map((process) =>
      open({
        process,
        fetch: async (input, init) => {
          const response = await fetch(input, init);
          const request = describeRequest(input, init);
          if (request.startsWith("GET ") && request.includes(REQUESTS)) {
            reads += 1;
            if (reads === 2) bothRead.resolve();
            // Without a lock, both starts see that no page is queued.
            await Promise.race([
              bothRead.promise,
              new Promise((resolve) => setTimeout(resolve, 1_000)),
            ]);
          }
          return response;
        },
      }),
    );

    const starts = await Promise.all(callers.map(({ start }) => start()));

    expect(starts.map(({ success }) => success)).toEqual([true, true]);
    expect(
      starts
        .map(({ queuedCount, updatedCount }) => [queuedCount, updatedCount])
        .toSorted(),
    ).toEqual([
      [0, 1],
      [1, 0],
    ]);
    expect(await kit.backfillRows(user)).toHaveLength(1);

    await Promise.all(callers.map(({ runStarted }) => runStarted()));
    expect(providerRuntime.requests).toHaveLength(1);
    expect(await kit.backfillRows(user)).toMatchObject([
      { overall_status: "completed", auto_tagging_attempts: 1 },
    ]);
    expect(await kit.contentTags(user, pageIds[0]!)).toMatchObject([
      { tag_id: tagId },
    ]);
  },
);

it("ends the pages it queued as failed when the queue write breaks off", async () => {
  const { user, pageIds, open } = await setUp(["Sourdough", "Baguette"]);
  await open().start([pageIds[0]!]);
  const { start, backfillRunner, sentry } = open({
    fetch: async (input, init) =>
      describeRequest(input, init).startsWith("POST ") &&
      describeRequest(input, init).includes(REQUESTS)
        ? databaseError("The insert failed")
        : fetch(input, init),
  });

  await expect(start()).rejects.toMatchObject({ message: "The insert failed" });

  expect(await kit.backfillRows(user)).toMatchObject([
    {
      content_entity_id: pageIds[0],
      overall_status: "failed",
      auto_tagging_status: "failed",
      last_error_message: "The insert failed",
    },
  ]);
  expect(backfillRunner.triggers).toEqual([]);
  expect(sentry.captured).toEqual([]);
});

it("returns the error of the queue write when the cleanup fails too", async () => {
  const { user, pageIds, open } = await setUp(["Sourdough", "Baguette"]);
  await open().start([pageIds[0]!]);
  const { start, sentry } = open({
    fetch: async (input, init) => {
      const request = describeRequest(input, init);
      if (!request.includes(REQUESTS)) return fetch(input, init);
      if (request.startsWith("POST "))
        return databaseError("The insert failed");
      if (request.includes('"overall_status":"failed"')) {
        return databaseError("The cleanup failed");
      }
      return fetch(input, init);
    },
  });

  await expect(start()).rejects.toMatchObject({ message: "The insert failed" });

  expect(sentry.captured).toMatchObject([
    {
      error: { message: "The cleanup failed" },
      options: { context: "auto-tagging-backfill:queue-cleanup" },
    },
  ]);
  expect(await kit.backfillRows(user)).toMatchObject([
    { content_entity_id: pageIds[0], overall_status: "queued" },
  ]);
});

it("queues the pages without the lock when the lock is unavailable", async () => {
  const { user, open } = await setUp(["Sourdough"]);
  const process = createProcess("postgres://127.0.0.1:1/unavailable");
  const { start, sentry, backfillRunner } = open({ process });

  expect(await start()).toMatchObject({ success: true, queuedCount: 1 });

  expect(await kit.backfillRows(user)).toMatchObject([
    { overall_status: "queued" },
  ]);
  expect(backfillRunner.triggers).toHaveLength(1);
  expect(sentry.captured).toMatchObject([
    { options: { context: "auto-tagging-backfill:queue-lock" } },
  ]);
});

it("ends the wait for another start after 30 seconds", async () => {
  const { user, ruleId, open } = await setUp(["Sourdough"]);
  const release = new AbortController();
  const locked = Promise.withResolvers<void>();
  const holding = Effect.runPromiseExit(
    createProcess().workOwnership.runIfFree(
      `auto-tagging-backfill-queue:${user.id}:${ruleId}`,
      Effect.andThen(
        Effect.sync(() => locked.resolve()),
        Effect.never,
      ),
    ),
    { signal: release.signal },
  );
  onTestFinished(async () => {
    release.abort();
    await holding;
    vi.useRealTimers();
  });
  await locked.promise;
  const waiting = createProcess();
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout"],
    now: Date.now(),
    shouldAdvanceTime: true,
  });

  const outcome = expect(open({ process: waiting }).start()).rejects.toThrow(
    "still being queued",
  );
  await vi.waitFor(
    async () => {
      const { rows } = await backend.db.query(
        "select 1 from pg_locks join pg_stat_activity using (pid) where application_name = $1 and locktype = 'advisory' and not granted",
        [waiting.name],
      );
      expect(rows).toHaveLength(1);
    },
    { timeout: 10_000 },
  );
  await vi.advanceTimersByTimeAsync(30_000);
  await outcome;

  expect(await kit.backfillRows(user)).toEqual([]);
});

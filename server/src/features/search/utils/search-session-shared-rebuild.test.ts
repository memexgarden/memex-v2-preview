/** Readers of one lost session. The session store and the search are real. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SearchFlowInput } from "../logic/types";
import { runSearchFlow } from "./search-workflow";
import { createSearchWorld, testDocuments } from "./test-search-world";

type World = ReturnType<typeof createSearchWorld>;

const lost = { query: "bread", limit: 2, searchSessionId: "lost" };
const reranked = { ...lost, enableRerank: true, rerankWindow: 6 };

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const nextTask = () => new Promise((resolve) => setImmediate(resolve));

/** Holds each call to one part of the search until its signal or `release`. */
function holdCalls(world: World, name: "retrieve" | "rerankJev") {
  const signals: Array<AbortSignal | undefined> = [];
  const released = Promise.withResolvers<void>();
  const answer = world.searchWorkflow[name] as (
    input: { signal?: AbortSignal },
    ...rest: unknown[]
  ) => Promise<unknown>;
  Object.assign(world.searchWorkflow, {
    [name]: async (input: { signal?: AbortSignal }, ...rest: unknown[]) => {
      signals.push(input.signal);
      await new Promise<void>((resolve, reject) => {
        void released.promise.then(resolve);
        input.signal?.addEventListener("abort", () =>
          reject(new Error("The call stopped")),
        );
      });
      return answer(input, ...rest);
    },
  });
  return {
    signals,
    release: released.resolve,
    stopped: () => signals.filter((signal) => signal?.aborted).length,
  };
}

/** Reads a page for a client that can leave. */
function readPage(world: World, input: SearchFlowInput) {
  const client = new AbortController();
  const page = runSearchFlow(
    input,
    world.deps({
      request: new Request("https://api.test/search", {
        signal: client.signal,
      }),
    }),
  );
  return {
    page,
    leave: async () => {
      client.abort();
      await expect(page).rejects.toThrow("Request cancelled");
      await nextTask();
    },
  };
}

/** Two readers of one lost session. The second waits for the first. */
async function openTwoReaders(
  input: SearchFlowInput,
  held: "retrieve" | "rerankJev",
) {
  const world = createSearchWorld({
    documents: testDocuments(9),
    services: { typeSafe: { hasApiKey: () => held === "rerankJev" } },
  });
  const calls = holdCalls(world, held);
  const first = readPage(world, { ...input, offset: 2 });
  await vi.waitFor(() => expect(calls.signals.length).toBeGreaterThan(0));
  await nextTask();
  const lookups = vi.spyOn(world.searchWorkflow.searchSessionStore, "get");
  const second = readPage(world, { ...input, offset: 4 });
  await vi.waitFor(() =>
    expect(lookups).toHaveLastReturnedWith(
      expect.objectContaining({
        id: "lost",
        state: expect.objectContaining({ status: "building" }),
      }),
    ),
  );
  await nextTask();
  return { world, calls, first, second, started: calls.signals.length };
}

test.each([
  {
    build: "ranked list",
    input: lost,
    held: "retrieve" as const,
    page: ["doc-5", "doc-6"],
  },
  {
    build: "paid reranked block",
    input: reranked,
    held: "rerankJev" as const,
    page: ["doc-2", "doc-1"],
  },
])(
  "the rebuild of a $build goes on for the reader that stays",
  async ({ input, held, page }) => {
    const { world, calls, first, second, started } = await openTwoReaders(
      input,
      held,
    );

    await first.leave();
    expect(calls.stopped()).toBe(0);
    calls.release();
    const { results, meta } = await second.page;

    expect(results.map(({ id }) => id)).toEqual(page);
    expect(meta).toMatchObject({
      searchSessionId: "lost",
      searchSessionReused: true,
    });
    expect(calls.signals).toHaveLength(started);
    expect(world.reported).toEqual([]);
  },
);

test.each([
  { build: "ranked list", input: lost, held: "retrieve" as const },
  { build: "reranked block", input: reranked, held: "rerankJev" as const },
])(
  "the rebuild of a $build ends when no reader is left",
  async ({ input, held }) => {
    const { world, calls, first, second, started } = await openTwoReaders(
      input,
      held,
    );

    await second.leave();
    expect(calls.stopped()).toBe(0);
    await first.leave();

    expect(calls.stopped()).toBe(started);
    expect(calls.signals).toHaveLength(started);
    expect(world.reported).toEqual([]);

    // The stopped build leaves nothing behind that a later reader waits for.
    calls.release();
    const later = await readPage(world, { ...input, offset: 2 }).page;
    expect(later.meta).toMatchObject({
      searchSessionId: "lost",
      searchSessionRebuilt: true,
    });
  },
);

test("the rebuild ends when the reader that started it leaves first", async () => {
  const { world, calls, first, second, started } = await openTwoReaders(
    lost,
    "retrieve",
  );

  await first.leave();
  expect(calls.stopped()).toBe(0);
  await second.leave();

  expect(calls.stopped()).toBe(started);
  expect(calls.signals).toHaveLength(started);
  expect(world.reported).toEqual([]);
});

test("a rebuild that fails after its first reader left is reported once", async () => {
  const world = createSearchWorld({
    workflow: {
      retrieve: async () => {
        throw new Error("retrieval is down");
      },
    },
  });
  const calls = holdCalls(world, "retrieve");
  const first = readPage(world, { ...lost, offset: 2 });
  await vi.waitFor(() => expect(calls.signals.length).toBeGreaterThan(0));
  const second = readPage(world, { ...lost, offset: 4 });
  const failure = expect(second.page).rejects.toThrow("retrieval is down");
  await nextTask();

  await first.leave();
  calls.release();

  await failure;
  expect(world.reported).toMatchObject([{ context: "search:session-rebuild" }]);
});

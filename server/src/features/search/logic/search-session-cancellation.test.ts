import { expect, test, vi } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import type { OpenRouterServiceInterface } from "../../open-router/types";
import {
  createRecordedSearch,
  parseEvents,
  settled,
} from "../utils/test-recorded-search";

const ranking = "qdrant_rerank_candidates_v1";
const pageRead = "get_content_entities";
const scopeRead = "qdrant_search_content_scope_v1";
// OpenRouter reranks the results of this profile.
const reranked = { enableRerank: true, rerankProfile: "source-discovery" };
const savedThisYear = { timeRange: { start: Date.parse("2026-01-01") } };

/** Holds the first rerank call until its signal or `answer` ends it. */
function holdRerank() {
  const signals: Array<AbortSignal | undefined> = [];
  const ranked = { content: '{"rankedIds":["c1","c2","c3"]}' };
  const answered = Promise.withResolvers<void>();
  const chat: OpenRouterServiceInterface["chat"] = (options) => {
    signals.push(options.signal);
    if (signals.length > 1) return Promise.resolve(ranked);
    return new Promise((resolve, reject) => {
      void answered.promise.then(() => resolve(ranked));
      options.signal?.addEventListener("abort", () =>
        reject(new Error("The model call stopped")),
      );
    });
  };
  return { signals, chat, answer: answered.resolve };
}

async function setup(rerankModel?: OpenRouterServiceInterface["chat"]) {
  const world = await createRecordedSearch(
    await createTestBackend(),
    rerankModel,
  );
  const readPage = async (input: object) =>
    parseEvents(await (await world.stream(input)).text());
  /** A new process rebuilds the first session of a library that has content. */
  const warmUp = async () => {
    await readPage({ query: "OpenClaw" });
    await readPage({ query: "OpenClaw" });
    await settled();
  };
  return {
    ...world,
    readPage,
    warmUp,
    /** The session of a search whose ranked list is ready. */
    openSession: async () => {
      await warmUp();
      const [{ meta }] = await readPage({});
      await settled();
      world.requests.length = 0;
      return meta.searchSessionId;
    },
  };
}

test.each([
  { page: "the first page", input: {}, read: pageRead },
  {
    page: "a page with a new filter",
    hasSession: true,
    input: { ...savedThisYear, offset: 1 },
    read: scopeRead,
  },
])(
  "a closed stream stops the reads of $page",
  async ({ hasSession, input, read }) => {
    const world = await setup();
    const searchSessionId = hasSession && (await world.openSession());
    world.control.hold = read;
    const response = await world.stream({ ...input, searchSessionId });
    await vi.waitFor(() => expect(world.held).toHaveLength(1));
    const before = world.requests.length;

    await response.body?.cancel();

    await vi.waitFor(() => expect(world.held[0]?.aborted).toBe(true));
    await settled();
    expect(world.requests.slice(before)).toEqual([]);
    expect(world.reported).toEqual([]);
  },
);

test("a reader gets its page when the reader that rebuilds the session leaves", async () => {
  const world = await setup();
  await world.warmUp();
  world.control.hold = ranking;
  const searchSessionId = crypto.randomUUID();
  const first = await world.stream({ offset: 1, searchSessionId });
  await vi.waitFor(() => expect(world.held.length).toBeGreaterThan(0));
  const second = await world.stream({ offset: 2, searchSessionId });
  await settled();
  const rankings = world.held.length;

  await first.body?.cancel();
  await settled();
  expect(world.held.some((signal) => signal?.aborted)).toBe(false);
  world.release();

  const [page] = parseEvents(await second.text());
  expect(world.library).toContain(page.results[0].id);
  expect(world.held).toHaveLength(rankings);
  expect(world.reported).toEqual([]);
});

test("a reader gets its page when the reader that rebuilds a ranked block leaves", async () => {
  const { signals, chat, answer } = holdRerank();
  const world = await setup(chat);
  await world.warmUp();
  const input = {
    ...reranked,
    searchSessionId: crypto.randomUUID(),
  };
  const first = await world.stream({ ...input, offset: 1 });
  await vi.waitFor(() => expect(signals).toHaveLength(1));
  const second = await world.stream({ ...input, offset: 2 });
  await settled();
  expect(signals).toHaveLength(1);

  await first.body?.cancel();
  await settled();
  expect(signals[0]?.aborted).toBe(false);
  answer();

  const [page] = parseEvents(await second.text());
  expect(world.library).toContain(page.results[0].id);
  expect(signals).toHaveLength(1);
  expect(world.reported).toEqual([]);
});

test.each([
  { last: "waited for it", order: [0, 1] },
  { last: "started it", order: [1, 0] },
])(
  "the rebuild of a session stops when the last reader, who $last, leaves",
  async ({ order }) => {
    const world = await setup();
    world.control.hold = ranking;
    const searchSessionId = crypto.randomUUID();
    const first = await world.stream({ offset: 1, searchSessionId });
    await vi.waitFor(() => expect(world.held.length).toBeGreaterThan(0));
    const second = await world.stream({ offset: 2, searchSessionId });
    await settled();
    const readers = [first, second];
    const before = world.requests.length;

    await readers[order[0]].body?.cancel();
    await settled();
    expect(world.held.some((signal) => signal?.aborted)).toBe(false);
    await readers[order[1]].body?.cancel();

    await vi.waitFor(() =>
      expect(world.held.every((signal) => signal?.aborted)).toBe(true),
    );
    await settled();
    expect(world.requests.slice(before)).toEqual([]);
    expect(world.reported).toEqual([]);

    // The stopped build leaves nothing behind that a later reader waits for.
    world.control.hold = undefined;
    const [page] = await world.readPage({ offset: 1, searchSessionId });
    expect(world.library).toContain(page.results[0].id);
  },
);

test("the rebuild of a ranked block stops its model call when no reader is left", async () => {
  const { signals, chat } = holdRerank();
  const world = await setup(chat);
  const input = { ...reranked, searchSessionId: crypto.randomUUID() };
  const first = await world.stream({ ...input, offset: 1 });
  await vi.waitFor(() => expect(signals).toHaveLength(1));
  const second = await world.stream({ ...input, offset: 2 });
  await settled();

  await first.body?.cancel();
  await settled();
  expect(signals[0]?.aborted).toBe(false);
  await second.body?.cancel();

  await vi.waitFor(() => expect(signals[0]?.aborted).toBe(true));
  expect(signals).toHaveLength(1);
  expect(world.reported).toEqual([]);
  const [page] = await world.readPage({ ...input, offset: 1 });
  expect(world.library).toContain(page.results[0].id);
});

test("a rebuild that fails after its first reader left is reported once", async () => {
  const world = await setup();
  world.control.hold = ranking;
  const searchSessionId = crypto.randomUUID();
  const first = await world.stream({ offset: 1, searchSessionId });
  await vi.waitFor(() => expect(world.held.length).toBeGreaterThan(0));
  const second = await world.stream({ offset: 2, searchSessionId });
  await settled();
  world.control.answer = [
    ranking,
    () => Response.json({ message: "retrieval is down" }, { status: 400 }),
  ];

  await first.body?.cancel();
  world.release();

  expect(await second.text()).toContain("retrieval is down");
  expect(world.reported).toHaveLength(1);
});

test("a closed stream stops the model call that reranks its page", async () => {
  const { signals, chat } = holdRerank();
  const world = await setup(chat);
  const response = await world.stream(reranked);
  await vi.waitFor(() => expect(signals).toHaveLength(1));
  const before = world.requests.length;

  await response.body?.cancel();

  await vi.waitFor(() => expect(signals[0]?.aborted).toBe(true));
  await settled();
  expect(signals).toHaveLength(1);
  expect(world.requests.slice(before)).toEqual([]);
  expect(world.reported).toEqual([]);
});

test("a reader gets its page when another query stops the ranked list", async () => {
  const world = await setup();
  await world.openSession();
  // A filtered first page leaves the full ranked list to a later build.
  const input = { ...savedThisYear, query: "Claude Code" };
  const response = await world.stream(input);
  const reader = response.body!.getReader();
  const { value } = await reader.read();
  const [{ meta }] = parseEvents(new TextDecoder().decode(value));
  world.control.hold = ranking;
  await reader.cancel();
  await vi.waitFor(() => expect(world.held.length).toBeGreaterThan(0));
  const second = await world.stream({
    ...input,
    offset: 1,
    searchSessionId: meta.searchSessionId,
  });
  await settled();
  world.control.hold = undefined;

  await world.readPage({ query: "OpenClaw" });

  const [page] = parseEvents(await second.text());
  expect(world.library).toContain(page.results[0].id);
  expect(world.held.every((signal) => signal?.aborted)).toBe(true);
  expect(world.reported).toEqual([]);
});

test("a runtime without waitUntil still builds the full ranked list", async () => {
  const world = await setup();
  await world.openSession();
  const input = { ...savedThisYear, query: "Claude Code" };

  const first = await world.searchPage(input);
  const { searchSessionId } = first.meta;
  const later = await world.searchPage({
    ...input,
    offset: 1,
    searchSessionId,
  });

  expect(world.library).toContain(later.results[0].id);
  expect(later.meta).toMatchObject({
    searchSessionId,
    searchSessionReused: true,
  });
  expect(world.reported).toEqual([]);
});

test("a server that stops waits for the record of the query", async () => {
  const world = await setup();
  const tasks: Promise<unknown>[] = [];
  world.edgeRuntime.getWaitUntil = () => (task) => {
    tasks.push(task);
  };
  world.control.hold = "user_query_events";
  await world.readPage({});
  await vi.waitFor(() => expect(world.held).toHaveLength(1));

  let finished = false;
  const stopped = Promise.all(tasks).then(() => {
    finished = true;
  });
  await settled();
  expect(finished).toBe(false);

  world.release();
  await stopped;
  expect(await world.queryEvents()).toBe(1);
});

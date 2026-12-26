import { setImmediate } from "node:timers/promises";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import { expect, test, vi } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import {
  createRecordedSearch,
  parseEvents,
  settled,
  transcript,
} from "../utils/test-recorded-search";

const scopeRead = "qdrant_search_content_scope_v1";
const setup = async () => createRecordedSearch(await createTestBackend());

test.each([
  { page: "the first page", input: {}, ranking: "qdrant_rerank_candidates_v1" },
  {
    page: "a page without a session",
    input: { persistSearchSession: false },
    ranking: "qdrant_hybrid_search_v1",
  },
])("a closed stream stops the search of $page", async ({ input, ranking }) => {
  const world = await setup();
  world.control.hold = ranking;
  const response = await world.stream(input);
  await vi.waitFor(() => expect(world.held).toHaveLength(1));
  const requestsBefore = world.requests.length;

  await response.body?.cancel();

  await vi.waitFor(() => expect(world.held[0]?.aborted).toBe(true));
  await settled();
  expect(world.requests.slice(requestsBefore)).toEqual([]);
  expect(await world.queryEvents()).toBe(0);
  expect(world.reported).toEqual([]);
});

test("a closed stream leaves the search of another stream", async () => {
  const world = await setup();
  world.control.hold = "qdrant_rerank_candidates_v1";
  const [closed, open] = await Promise.all([world.stream(), world.stream()]);
  await vi.waitFor(() => expect(world.held).toHaveLength(1));

  await closed.body?.cancel();
  await settled();
  expect(world.held[0]?.aborted).not.toBe(true);
  world.release();

  const events = parseEvents(await open.text());
  expect(events.map(({ type }) => type)).toEqual([
    "results",
    "complete",
    undefined,
  ]);
  expect(world.library).toContain(events[0].results[0].id);
  expect(world.held).toHaveLength(1);
});

test("a stream that closes after its results keeps the ranked list and the next page", async () => {
  const world = await setup();
  const openPage = async (input: object) => {
    const reader = (await world.stream(input)).body!.getReader();
    const { value } = await reader.read();
    const [page] = parseEvents(new TextDecoder().decode(value));
    return { ...page, close: () => reader.cancel() };
  };
  // A new process rebuilds the first session of a library that has content.
  await (await openPage({ query: "OpenClaw" })).close();
  await (await openPage({ query: "OpenClaw" })).close();
  const first = await openPage({});
  const { searchSessionId } = first.meta;
  await first.close();
  await settled();

  // The second page is ready, so the held read prepares the third page.
  world.control.hold = "get_content_entities";
  const second = await openPage({ offset: 1, searchSessionId });
  await vi.waitFor(() => expect(world.held).toHaveLength(1));
  await second.close();
  await settled();
  world.release();
  const third = await openPage({ offset: 2, searchSessionId });
  await third.close();

  expect(
    [first, second, third].map(({ results }) => results[0].id).sort(),
  ).toEqual(world.library.toSorted());
  expect([second, third].map(({ meta }) => meta.searchSessionReused)).toEqual([
    true,
    true,
  ]);
  expect(world.held).toHaveLength(1);
  expect(world.reported).toEqual([]);
});

test("a full response has the stored transcript", async () => {
  const world = await setup();

  const { results } = await world.search();

  expect(results).toHaveLength(3);
  expect(results.find(({ type }) => type === "youtube")).toMatchObject({
    media: [{ transcript }],
  });
});

const reads = ["content_entities", "transcript"];

test.each(reads)(
  "a client that leaves during the read of %s starts no next read",
  async (current) => {
    const world = await setup();
    world.control.hold = current;
    const client = new AbortController();
    const outcome = expect(world.search(client.signal)).rejects.toThrow(
      RequestCancelledError,
    );
    await vi.waitFor(() => expect(world.held).not.toHaveLength(0));

    client.abort();
    await outcome;
    world.release();
    await settled();

    expect(reads.filter((read) => world.requests.includes(read))).toEqual(
      reads.slice(0, reads.indexOf(current) + 1),
    );
  },
);

const failed = () =>
  Response.json({ message: "the read is down" }, { status: 400 });

test.each(reads)("a failed read of %s fails the search", async (current) => {
  const world = await setup();
  world.control.answer = [current, failed];

  await expect(world.search()).rejects.toMatchObject({
    message: "the read is down",
  });
});

test("a client that leaves stops the early read of the scope", async () => {
  const world = await setup();
  world.control.hold = scopeRead;
  const client = new AbortController();
  const response = world.search(client.signal);
  await vi.waitFor(() => expect(world.held).toHaveLength(1));

  client.abort();

  expect(await response).toMatchObject({
    results: [],
    error: "Request cancelled",
  });
  expect(world.held[0]?.aborted).toBe(true);
  expect(world.requests).not.toContain("qdrant_hybrid_search_v1");
});

test.each([
  { failure: "a failed read", answer: failed, error: "the read is down" },
  {
    failure: "an unreadable scope",
    answer: () => Response.json("no scope"),
    error: "Invalid PostgreSQL search scope",
  },
])("the search gets the error of $failure", async ({ answer, error }) => {
  const world = await setup();
  world.control.answer = [scopeRead, answer];

  expect(await world.search()).toMatchObject({ results: [], error });
});

test.each(["chunk text", "selector fallback", "demo caller"])(
  "closing a sessionless stream stops reads after the anchors (%s)",
  async (nextRead) => {
    const backend = await createTestBackend();
    const world = await createRecordedSearch(backend);
    if (nextRead === "selector fallback") {
      world.control.beforeHeldRead = async () => {
        await backend.db.query(
          `delete from public.content_search_chunk_anchors
           where search_chunk_id in (
             select id from public.content_search_chunks where content_entity_id = any($1)
           )`,
          [world.library],
        );
      };
    }
    world.control.holdResponse = "content_search_chunk_anchors";
    const demo = nextRead === "demo caller";
    const response = await world.stream(
      {
        ...(demo ? {} : { persistSearchSession: false }),
        includeChunkContext: true,
        limit: 3,
      },
      demo ? { sub: LOCAL_LANDING_DEMO_OWNER_USER_ID } : undefined,
    );
    const reader = response.body!.getReader();
    const { value } = await reader.read();
    const [page] = parseEvents(new TextDecoder().decode(value));
    expect(page.results.map(({ id }) => id).sort()).toEqual(
      world.library.toSorted(),
    );
    await world.responseReady;
    const before = world.requests.length;

    await reader.cancel();
    world.release();
    // The response is in memory. Drain its driver and Effect continuations.
    await setImmediate();

    expect(world.requests.slice(before)).toEqual([]);
    expect(world.held[0]?.aborted).toBe(true);
    expect(world.reported).toEqual([]);
  },
);

test("a retained page keeps loading chunks after the first reader leaves", async () => {
  const world = await setup();
  world.control.holdResponse = "content_search_chunk_anchors";
  const input = { includeChunkContext: true, limit: 3 };
  const [first, second] = await Promise.all([
    world.stream(input),
    world.stream(input),
  ]);
  const reader = first.body!.getReader();
  await reader.read();
  await world.responseReady;
  await reader.cancel();
  world.release();
  const events = parseEvents(await second.text());
  expect(world.held).toHaveLength(1);
  expect(world.held[0]?.aborted).toBe(false);
  expect(world.requests).toContain("content_search_chunks");
  expect(events.map(({ type }) => type)).toContain("complete");
  expect(world.reported).toEqual([]);
});

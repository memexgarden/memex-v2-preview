import { Effect } from "effect";
import { expect, onTestFinished, test, vi } from "vitest";
import { getSharedSearchSessionStore } from "../../core/live/search-process-state";
import { createTestBackend } from "../../core/tests/api";
import type { TypeSafeServiceInterface } from "../../typesafe/services/types";
import type { SharedWork } from "../utils/shared-work";
import {
  createRecordedSearch,
  parseEvents,
  settled,
} from "../utils/test-recorded-search";

const blocksOfTwo = { enableRerank: true, limit: 1, rerankWindow: 2 };

type JevRequest = {
  state: { documents: Record<string, string> };
  questions: { best?: { criteria: Record<string, string> } };
};

/** Jev, which ranks the last candidate first. A test can hold or fail a call. */
function createReranker() {
  const signals: AbortSignal[] = [];
  const control: { hold?: Promise<void>; error?: Error } = {};
  const rank = async (
    criteria: Record<string, string>,
    signal: AbortSignal,
  ) => {
    signals.push(signal);
    const { hold, error } = control;
    await Promise.race([
      hold,
      new Promise<never>((_resolve, reject) =>
        signal.addEventListener("abort", () =>
          reject(new Error("The model call stopped")),
        ),
      ),
    ]);
    if (error) throw error;
    const keys = Object.keys(criteria);
    const total = (keys.length * (keys.length + 1)) / 2;
    return {
      best: {
        type: "choice",
        probabilities: Object.fromEntries(
          keys.map((key, index) => [key, (index + 1) / total]),
        ),
      },
    };
  };
  const judge = (documents: Record<string, string>) =>
    Object.fromEntries(
      Object.keys(documents).map((_, index) => [
        `d${index + 1}`,
        { type: "noul", noul: 0.9 },
      ]),
    );
  const service = {
    hasApiKey: () => true,
    evaluate: ({ state, questions }: JevRequest) =>
      Effect.tryPromise({
        try: async (signal) => ({
          model: "jev-test",
          answers: questions.best
            ? await rank(questions.best.criteria, signal)
            : judge(state.documents),
          usage: { input_tokens: 1, output_tokens: 0 },
        }),
        catch: (error) => error,
      }),
  } as unknown as TypeSafeServiceInterface;
  return {
    service,
    signals,
    /** Holds the calls that start now. The calls after `answer` do not wait. */
    hold: (error?: Error) => {
      const held = Promise.withResolvers<void>();
      onTestFinished(() => held.resolve());
      control.hold = held.promise;
      control.error = error;
      return () => {
        control.hold = undefined;
        control.error = undefined;
        held.resolve();
      };
    },
  };
}

/** Counts the readers that wait for the blocks of the real session store. */
function countBlockReaders() {
  const store = getSharedSearchSessionStore();
  const put = store.put.bind(store);
  const readers: SharedWork<unknown>[] = [];
  const watch = (work: SharedWork<unknown>) => {
    const { enter } = work;
    work.enter = () => {
      enter();
      readers.push(work);
    };
  };
  store.put = (userId, key, state, id) => {
    if (state.status === "building" && state.work) watch(state.work);
    const session = put(userId, key, state, id);
    const { blockBuilds } = session;
    const set = blockBuilds.set.bind(blockBuilds);
    blockBuilds.set = (start, work) => {
      watch(work);
      return set(start, work);
    };
    return session;
  };
  onTestFinished(() => {
    store.put = put;
  });
  return readers;
}

async function setup() {
  const readers = countBlockReaders();
  const reranker = createReranker();
  const world = await createRecordedSearch(
    await createTestBackend(),
    undefined,
    reranker.service,
  );
  // The second block needs two results, because one result is not reranked.
  await world.saveCopy();
  // A new process rebuilds the first session of a library that has content.
  await world.searchPage({ query: "OpenClaw" });
  await world.searchPage({ query: "OpenClaw" });
  await settled();
  reranker.signals.length = 0;

  /** Two readers of one block. The second waits for the first. */
  const openTwoReaders = async (
    pages: { searchSessionId?: string; offset: number }[],
    error?: Error,
  ) => {
    const answer = reranker.hold(error);
    const before = reranker.signals.length;
    const first = await world.stream({ ...blocksOfTwo, ...pages[0] });
    await vi.waitFor(() => expect(reranker.signals).toHaveLength(before + 1));
    const block = readers.at(-1);
    const second = await world.stream({ ...blocksOfTwo, ...pages[1] });
    // Without the second reader, the block stops when the first one leaves.
    await vi.waitFor(() =>
      expect(readers.filter((work) => work === block)).toHaveLength(2),
    );
    expect(reranker.signals).toHaveLength(before + 1);
    return { answer, first, second, call: reranker.signals[before] };
  };
  const readPage = async (page: { searchSessionId?: string; offset: number }) =>
    world.searchPage({ ...blocksOfTwo, ...page });
  return {
    ...world,
    signals: reranker.signals,
    openTwoReaders,
    readPage,
    /** A session with its first block, and two readers of the second block. */
    openSecondBlock: async (error?: Error) => {
      const { results, meta } = await readPage({ offset: 0 });
      const { searchSessionId } = meta;
      expect(reranker.signals).toHaveLength(1);
      const readers = await openTwoReaders(
        [
          { searchSessionId, offset: 2 },
          { searchSessionId, offset: 3 },
        ],
        error,
      );
      return {
        ...readers,
        shown: results[0].id,
        readPage: (offset: number) => readPage({ searchSessionId, offset }),
      };
    },
  };
}

test("a reader gets the block that another reader started and left", async () => {
  const world = await setup();
  const { answer, first, second, call, shown, readPage } =
    await world.openSecondBlock();

  await first.body?.cancel();
  await settled();
  expect(call.aborted).toBe(false);
  answer();

  const [page] = parseEvents(await second.text());
  expect(page.meta.searchSessionReused).toBe(true);
  const other = await readPage(2);
  const ids = [shown, other.results[0].id, page.results[0].id];
  expect(new Set(ids).size).toBe(3);
  expect(world.signals).toHaveLength(2);
  expect(world.reported).toEqual([]);
});

test("a block stops when no reader is left", async () => {
  const world = await setup();
  const { answer, first, second, call, readPage } =
    await world.openSecondBlock();

  await first.body?.cancel();
  await settled();
  expect(call.aborted).toBe(false);
  await second.body?.cancel();

  await vi.waitFor(() => expect(call.aborted).toBe(true));
  await settled();
  expect(world.signals).toHaveLength(2);
  expect(world.reported).toEqual([]);

  answer();
  expect((await readPage(2)).results).toHaveLength(1);
  expect(world.signals).toHaveLength(3);
});

test("a failed block is reported once and a later reader can try again", async () => {
  const world = await setup();
  const failure = new Error("The reranker is down");
  const { answer, first, second, readPage } =
    await world.openSecondBlock(failure);

  await first.body?.cancel();
  answer();

  expect(parseEvents(await second.text())).toEqual([
    { error: failure.message },
  ]);
  expect(world.signals).toHaveLength(2);
  expect(world.reported).toEqual([failure]);

  expect((await readPage(3)).results).toHaveLength(1);
  expect(world.signals).toHaveLength(3);
});

test("a tag change during a shared block keeps the block out of the session", async () => {
  const world = await setup();
  const { answer, first, second, readPage } = await world.openSecondBlock();
  await first.body?.cancel();
  await settled();

  // The library listener does this when another user edits a shared tag.
  getSharedSearchSessionStore().invalidateFilteredViews(crypto.randomUUID());
  answer();
  const [page] = parseEvents(await second.text());

  expect(page.results).toHaveLength(1);
  // The reader ranked the block for itself, and stored none either.
  expect(world.signals).toHaveLength(3);
  expect((await readPage(2)).meta.searchSessionReused).toBe(false);
  expect(world.signals).toHaveLength(4);
  await readPage(3);
  expect(world.signals).toHaveLength(4);
});

test("an item saved during a shared block ends the session", async () => {
  const world = await setup();
  const { answer, first, second, readPage } = await world.openSecondBlock();
  await first.body?.cancel();
  await settled();

  await world.saveCopy();
  answer();
  await second.text();
  const calls = world.signals.length;

  expect((await readPage(2)).meta.searchSessionReused).toBe(false);
  expect(world.signals.length).toBeGreaterThan(calls);
});

test("a tag change during the rebuild of a lost block fences its write", async () => {
  const world = await setup();
  const lost = { searchSessionId: crypto.randomUUID(), offset: 1 };
  const { answer, first, second } = await world.openTwoReaders([lost, lost]);
  await first.body?.cancel();
  await settled();

  getSharedSearchSessionStore().invalidateFilteredViews(crypto.randomUUID());
  answer();

  expect(parseEvents(await second.text())).toEqual([
    { error: "The rebuilt search block could not be retained" },
  ]);
  expect(world.reported).toHaveLength(1);
  expect((await world.readPage(lost)).meta.searchSessionReused).toBe(false);
  expect(world.signals).toHaveLength(2);
});

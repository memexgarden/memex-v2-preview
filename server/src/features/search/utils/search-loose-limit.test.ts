import { expect, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import type { SearchFlowInput } from "../logic/types";
import { answerAsJev } from "./test-jev-answers";
import { createRecordedSearch, settled } from "./test-recorded-search";

const ITEMS = 16;
const blocksOfFour = {
  query: "Claude Code",
  enableRerank: true,
  limit: 2,
  rerankWindow: 4,
};

/**
 * Follows the pages of an AI search until it says that no more follow. The
 * judge finds so many good matches in the first block, the second and so on.
 */
async function readList(
  goodInBlocks: number[],
  {
    limitLooseResults = true,
    ...input
  }: Partial<SearchFlowInput> & {
    limitLooseResults?: boolean;
  } = {},
) {
  let block = 0;
  const { service } = answerAsJev({
    judge: (documents) => {
      const good = goodInBlocks[block++] ?? 0;
      return documents.map((_, index) => index < good);
    },
  });
  const world = await createRecordedSearch(
    await createTestBackend(),
    undefined,
    service,
  );
  await Promise.all(
    Array.from({ length: ITEMS - world.library.length }, world.saveCopy),
  );
  // A new process rebuilds the first session of a library that has content.
  await world.searchPage({ query: "OpenClaw" });
  await world.searchPage({ query: "OpenClaw" });
  await settled();
  const ids: string[] = [];
  const goodIds: string[] = [];
  let next: Partial<SearchFlowInput> | undefined = {};
  while (next) {
    const { results, meta } = await world.searchPage(
      { ...blocksOfFour, ...input, ...next },
      limitLooseResults,
    );
    ids.push(...results.map(({ id }) => id));
    goodIds.push(...(meta.goodMatchResultIds ?? []));
    next = meta.hasMore
      ? { offset: meta.nextOffset, searchSessionId: meta.searchSessionId }
      : undefined;
  }
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.slice(0, goodIds.length)).toEqual(goodIds);
  return { good: goodIds.length, loose: ids.length - goodIds.length };
}

test("ten loosely related results follow the good matches over several blocks", async () => {
  expect(await readList([2])).toEqual({ good: 2, loose: 10 });
});

test("ten loosely related results follow the good matches in one block", async () => {
  const page = { limit: ITEMS, rerankWindow: ITEMS };

  expect(await readList([2], page)).toEqual({ good: 2, loose: 10 });
});

test("good matches that fill a block continue in the next one", async () => {
  expect(await readList([4, 1])).toEqual({ good: 5, loose: 10 });
});

test("the limit holds when only the earlier block has good matches", async () => {
  expect(await readList([4, 0])).toEqual({ good: 4, loose: 10 });
});

test("a search without good matches keeps all its results", async () => {
  expect(await readList([0])).toEqual({ good: 0, loose: ITEMS });
});

test("a caller that does not ask for the limit gets all results", async () => {
  expect(await readList([2], { limitLooseResults: false })).toEqual({
    good: 2,
    loose: ITEMS - 2,
  });
});

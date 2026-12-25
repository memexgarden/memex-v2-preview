import { expect, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { answerAsJev, type JevAnswers } from "./test-jev-answers";
import { createRecordedSearch } from "./test-recorded-search";

const ids = (results: Array<{ id: string }>) => results.map(({ id }) => id);

/** The recorded video, the post about it and the post on another site. */
async function setup(answers: JevAnswers = {}) {
  const { judged, service } = answerAsJev(answers);
  const world = await createRecordedSearch(
    await createTestBackend(),
    undefined,
    service,
  );
  const [video, post, otherPost] = world.library;
  return { ...world, judged, video, post, otherPost };
}
const text = {
  query: "Claude Code",
  searchMode: "lexical",
  limit: 10,
} as const;
const deep = {
  query: "Claude Code",
  enableRerank: true,
  limit: 3,
  rerankWindow: 3,
};
const isAboutQuestNutrition = (document: string) =>
  document.includes("multi-million dollar business");

test("text search puts the results that match the query first", async () => {
  const { searchPage, post, otherPost } = await setup();

  const { results, meta } = await searchPage(text);

  expect(meta.goodMatchResultIds).toContain(post);
  // This post has only the word Claude.
  expect(meta.goodMatchResultIds).not.toContain(otherPost);
  expect(ids(results).at(-1)).toBe(otherPost);
});

test("a search by date names no good matches", async () => {
  const { searchPage } = await setup();

  const { results, meta } = await searchPage({ ...text, sortBy: "date-desc" });

  expect(results.length).toBeGreaterThan(0);
  expect(meta.goodMatchResultIds).toBeUndefined();
});

test("in AI search the judge decides over the words of the query", async () => {
  const { searchPage, otherPost } = await setup({
    judge: (documents) => documents.map(isAboutQuestNutrition),
  });

  const { results, meta } = await searchPage(deep);

  expect(results[0].id).toBe(otherPost);
  expect(meta.goodMatchResultIds).toEqual([otherPost]);
});

test("a result that the reranker is sure about is a good match", async () => {
  const { searchPage, otherPost } = await setup({
    judge: (documents) => documents.map(() => false),
    isBest: isAboutQuestNutrition,
  });

  const { meta } = await searchPage(deep);

  expect(meta.goodMatchResultIds).toEqual([otherPost]);
});

test("when the judge names none, no result is a good match", async () => {
  const { searchPage } = await setup({
    judge: (documents) => documents.map(() => false),
  });

  const { results, meta } = await searchPage(deep);

  expect(results).toHaveLength(3);
  expect(meta.goodMatchResultIds).toEqual([]);
});

test("when the judge fails, no result is named a good match", async () => {
  const { searchPage, reported } = await setup();

  const { results, meta } = await searchPage(deep);

  expect(results).toHaveLength(3);
  expect(meta.goodMatchResultIds).toBeUndefined();
  expect(reported).toContainEqual(new Error("The judge is down"));
});

test.each([
  {
    name: "has no good matches once a loose result was shown",
    judge: (documents: string[]) => documents.map((_, index) => index === 0),
    shown: 1,
    later: 0,
  },
  {
    name: "can have good matches while every result was one",
    judge: (documents: string[]) => documents.map(() => true),
    shown: 2,
    later: 1,
  },
])("a later block $name", async ({ judge, shown, later }) => {
  const { searchPage, judged } = await setup({ judge });
  // Each recorded item names Claude.
  const blocksOfTwo = { ...deep, query: "Claude", limit: 2, rerankWindow: 2 };

  // A new process rebuilds the first session of a library that has content.
  await searchPage({ ...text, query: "OpenClaw" });
  await searchPage({ ...text, query: "OpenClaw" });

  const first = await searchPage(blocksOfTwo);
  const second = await searchPage({
    ...blocksOfTwo,
    offset: 2,
    searchSessionId: first.meta.searchSessionId,
  });

  // One result is left for the second block, so there is nothing to judge.
  expect(judged).toHaveLength(1);
  expect(first.meta.goodMatchResultIds).toHaveLength(shown);
  expect(second.results).toHaveLength(1);
  expect(second.meta.goodMatchResultIds).toHaveLength(later);
});

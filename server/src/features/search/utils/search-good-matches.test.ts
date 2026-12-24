import { expect, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import type { TypeSafeServiceInterface } from "../../typesafe/services/types";
import { createRecordedSearch } from "./test-recorded-search";

const ids = (results: Array<{ id: string }>) => results.map(({ id }) => id);

type JevRequest = {
  state: { documents: Record<string, string> };
  questions: Record<string, { criteria?: Record<string, string> }>;
};
type JevAnswers = {
  /** The documents that the judge finds good. */
  judge?: (documents: string[]) => boolean[];
  /** The document that the reranker is sure about. */
  isBest?: (document: string) => boolean;
};

/** Jev, which answers from the texts it gets. */
function answerAsJev({ judge, isBest }: JevAnswers) {
  const judged: string[][] = [];
  const evaluate = async ({ state, questions }: JevRequest) => {
    const usage = { input_tokens: 1, output_tokens: 0 };
    if (questions.best?.criteria) {
      const probabilities = Object.fromEntries(
        Object.entries(questions.best.criteria).map(([key, text]) => [
          key,
          isBest?.(text) ? 0.9 : 0.05,
        ]),
      );
      return {
        model: "jev-test",
        answers: { best: { type: "choice", probabilities } },
        usage,
      };
    }
    if (!questions.d1) throw new Error("The test has no query classifier");
    const documents = Object.values(state.documents);
    judged.push(documents);
    if (!judge) throw new Error("The judge is down");
    const good = judge(documents);
    return {
      model: "jev-test",
      answers: Object.fromEntries(
        documents.map((_, index) => [
          `d${index + 1}`,
          { type: "noul", noul: good[index] ? 0.9 : 0.01 },
        ]),
      ),
      usage,
    };
  };
  const service = {
    hasApiKey: () => true,
    evaluate,
  } as unknown as TypeSafeServiceInterface;
  return { judged, service };
}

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

test("when the judge names none, the words of the query decide", async () => {
  const { searchPage, post, otherPost } = await setup({
    judge: (documents) => documents.map(() => false),
  });

  const { meta } = await searchPage(deep);

  expect(meta.goodMatchResultIds).toContain(post);
  expect(meta.goodMatchResultIds).not.toContain(otherPost);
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

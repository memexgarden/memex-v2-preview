import { expect, test } from "vitest";
import type { JevSearchDeps, SearchRerankCandidateSummary } from "./types";
import { JevSearchMatchLogic } from "./jev-search-match-logic";

const candidate = (id: string, text: string): SearchRerankCandidateSummary => ({
  id,
  type: "web",
  title: `Title of ${id}`,
  evidence: [
    {
      matchedSourceContentId: id,
      chunks: [{ role: "matched", index: 0, type: "text", text }],
    },
  ],
});

type Request = {
  state: { search_query: string; documents: Record<string, string> };
  questions: Record<string, { type: string }>;
};

function createLogic(probabilities: number[]) {
  const requests: Request[] = [];
  const deps = {
    evaluateJev: async (request: Request) => {
      requests.push(request);
      return {
        answers: Object.fromEntries(
          Object.keys(request.questions).map((key, index) => [
            key,
            { type: "noul", noul: probabilities[index] ?? 0 },
          ]),
        ),
      };
    },
  } as unknown as JevSearchDeps;
  return { logic: new JevSearchMatchLogic(deps), requests };
}
const billingContext = {} as Parameters<
  JevSearchMatchLogic["findGoodMatches"]
>[0]["billingContext"];

test("the candidates that the model finds relevant are good matches", async () => {
  const { logic, requests } = createLogic([0.95, 0.02, 0.4]);

  const ids = await logic.findGoodMatches({
    query: "gta 6",
    candidates: [
      candidate("a", "GTA 6 trailer"),
      candidate("b", "Airports in Final Fantasy 5"),
      candidate("c", "Grand Theft Auto VI map"),
    ],
    billingContext,
  });

  expect(ids).toEqual(["a", "c"]);
  expect(requests[0].state).toMatchObject({
    search_query: "gta 6",
    documents: { d1: "Title of a\nGTA 6 trailer" },
  });
});

test("one request within the size limit holds all the candidates", async () => {
  const { logic, requests } = createLogic([]);

  await logic.findGoodMatches({
    query: "gta 6",
    candidates: Array.from({ length: 60 }, (_, index) =>
      candidate(`doc-${index}`, "長い文章 ".repeat(100)),
    ),
    billingContext,
  });

  expect(requests).toHaveLength(1);
  const [{ state, questions }] = requests;
  expect(Object.keys(state.documents)).toHaveLength(60);
  expect(Object.keys(questions)).toHaveLength(60);
  expect(
    new TextEncoder().encode(JSON.stringify({ state, questions })).length,
  ).toBeLessThanOrEqual(24_000);
});

import { describe, expect, test } from "vitest";
import { applySearchIntentHeuristics } from "./search-intent-heuristics";
import { buildLiteralSearchEvidence } from "./search-query-phrases";
import {
  buildLexicalCandidateConceptGroups,
  buildStrictSearchQueryText,
} from "./strict-search-query";
import {
  countSearchQueryTerms,
  getSearchResultPageSize,
  isLikelyNaturalLanguageSearchQuery,
} from "./index";
import {
  buildSearchQueryText,
  tokenizeQuery,
} from "@app/common/features/core/utils/search/search-query-text";
import { getSearchPrePaginationCoverageConfig } from "@app/common/features/core/utils/search/search-lexical-coverage";

describe("the words of a query", () => {
  test("keep a quoted phrase together", () => {
    expect(tokenizeQuery(`rye "slow rise" 'cold proof' it's ""`)).toEqual([
      { term: "rye", quoted: false },
      { term: "slow rise", quoted: true },
      { term: "cold proof", quoted: true },
      { term: "it's", quoted: false },
    ]);
    expect(countSearchQueryTerms(`rye "slow rise" cold-proof ...`)).toBe(4);
  });

  test("become the text of each match mode", () => {
    const query = ` rye "slow rise" (crust!) `;
    expect(buildSearchQueryText(query)).toBe(`rye OR "slow rise" OR crust`);
    expect(buildSearchQueryText(query, "AND")).toBe(`rye "slow rise" crust`);
    expect(buildSearchQueryText(query, "WEBSEARCH")).toBe(
      `rye "slow rise" (crust!)`,
    );
  });

  test("tell a sentence from a few keywords", () => {
    expect(isLikelyNaturalLanguageSearchQuery("rye starter")).toBe(false);
    expect(isLikelyNaturalLanguageSearchQuery("show me rye")).toBe(true);
    expect(isLikelyNaturalLanguageSearchQuery("rye starter cold proof")).toBe(
      true,
    );
  });

  test("ask for more results when the person remembers one item", () => {
    expect(getSearchResultPageSize("the post about rye starters")).toBe(30);
    expect(getSearchResultPageSize("rye starters")).toBe(15);
    expect(getSearchResultPageSize()).toBe(15);
  });
});

describe("the coverage of a query before paging", () => {
  const params = {
    query: "How do people feed rye starters and wheat doughs in cold kitchens",
    matchMode: "OR" as const,
  };

  test("uses the distinct topical words, without plurals", () => {
    expect(getSearchPrePaginationCoverageConfig(params)).toEqual({
      internalCoverageMode: "canonical_chunks_v1",
      internalCoverageTerms: [
        "feed",
        "rye",
        "starter",
        "wheat",
        "dough",
        "cold",
        "kitchen",
      ],
    });
  });

  test.each([
    { matchMode: "AND" as const },
    { sortBy: "date-desc" },
    { query: "rye starters" },
    { peopleSearchTerms: ["ada"] },
    { anchorGroups: [{ key: "rye", exactTerms: ["rye"], weight: 1 }] },
  ])("does not apply with %o", (change) => {
    expect(
      getSearchPrePaginationCoverageConfig({ ...params, ...change }),
    ).toBeUndefined();
  });
});

test("a query without a rewrite gives its words and its pairs", () => {
  expect(buildLiteralSearchEvidence("slow rise of rye bread videos")).toEqual({
    anchorGroups: ["slow", "rise", "rye", "bread"].map((word) => ({
      key: word,
      exactTerms: [word],
      weight: 1,
    })),
    phraseGroups: [
      { phrase: "slow rise of rye bread videos", weight: 1 },
      { phrase: "slow rise", weight: 0.55 },
      { phrase: "rye bread", weight: 0.55 },
    ],
  });
});

test("a quoted phrase has full weight in a query without a rewrite", () => {
  expect(
    buildLiteralSearchEvidence(`"slow rise" of rye bread`).phraseGroups,
  ).toContainEqual({ phrase: "slow rise", weight: 1 });
});

describe("the intent of a rewritten query", () => {
  test("keeps the quoted words as a required phrase and drops the excluded words", () => {
    expect(
      applySearchIntentHeuristics({
        originalQuery: `"slow rise" rye bread without yeast`,
        embeddingQuery: "slow rise rye bread",
        intent: {
          requiredTerms: ["rye", "yeast"],
          requiredPhrases: ["rye bread"],
          excludedTerms: ["yeast"],
          intentConfidence: "medium",
        },
      }),
    ).toMatchInlineSnapshot(`
      {
        "anchorGroups": [
          {
            "exactTerms": [
              "rye",
            ],
            "key": "rye",
            "weight": 1,
          },
          {
            "exactTerms": [
              "bread",
            ],
            "key": "bread",
            "weight": 1,
          },
        ],
        "embeddingQuery": "slow rise rye bread",
        "excludedTerms": [
          "yeast",
        ],
        "intentConfidence": "high",
        "phraseGroups": [
          {
            "phrase": "slow rise",
            "weight": 1,
          },
          {
            "phrase": "rye bread",
            "weight": 1,
          },
          {
            "phrase": "bread without",
            "weight": 1,
          },
          {
            "phrase": "without yeast",
            "weight": 0.1,
          },
        ],
        "requiredPhrases": [
          "slow rise",
        ],
        "requiredTerms": [
          "rye",
          "bread",
        ],
      }
    `);
  });

  test("moves a generic required word to the optional words", () => {
    expect(
      applySearchIntentHeuristics({
        originalQuery: "video about rye starters",
        embeddingQuery: "rye starters video",
        intent: { requiredTerms: ["video", "rye"], intentConfidence: "high" },
      }),
    ).toMatchInlineSnapshot(`
      {
        "anchorGroups": [
          {
            "exactTerms": [
              "rye",
            ],
            "key": "rye",
            "weight": 1,
          },
        ],
        "embeddingQuery": "rye starters video",
        "intentConfidence": "high",
        "optionalTerms": [
          "video",
        ],
        "phraseGroups": [
          {
            "phrase": "rye starters",
            "weight": 1,
          },
        ],
        "requiredTerms": [
          "rye",
        ],
      }
    `);
  });

  test("keeps a modifier that the rewrite dropped", () => {
    expect(
      applySearchIntentHeuristics({
        originalQuery: "faster proofing for cheaper bread",
        embeddingQuery: "proofing bread",
        intent: {
          anchorGroups: [
            { key: "Proofing", exactTerms: ["proofing", "rise"], weight: 0.9 },
            { key: "bread", exactTerms: ["bread", "rise"], weight: 2 },
          ],
          phraseGroups: [
            { phrase: "Faster proofing", weight: 0.8 },
            { phrase: "reduced cost", weight: 0.9 },
          ],
          optionalTerms: ["oven"],
          intentConfidence: "high",
        },
      }),
    ).toMatchInlineSnapshot(`
      {
        "anchorGroups": [
          {
            "exactTerms": [
              "faster",
            ],
            "key": "faster",
            "weight": 1,
          },
          {
            "exactTerms": [
              "proofing",
            ],
            "key": "proofing",
            "weight": 0.9,
          },
          {
            "exactTerms": [
              "cheaper",
            ],
            "key": "cheaper",
            "weight": 1,
          },
          {
            "exactTerms": [
              "bread",
              "rise",
            ],
            "key": "bread",
            "weight": 1,
          },
          {
            "exactTerms": [
              "oven",
            ],
            "key": "oven",
            "weight": 0.35,
          },
        ],
        "embeddingQuery": "faster proofing cheaper bread reduced cost",
        "intentConfidence": "high",
        "optionalTerms": [
          "oven",
        ],
        "phraseGroups": [
          {
            "phrase": "faster proofing",
            "weight": 0.8,
          },
          {
            "phrase": "cheaper bread",
            "weight": 1,
          },
          {
            "phrase": "reduced cost",
            "weight": 0.9,
          },
        ],
        "requiredTerms": [
          "faster",
          "proofing",
          "cheaper",
          "bread",
        ],
      }
    `);
  });

  test("does not need a word again that a quoted phrase has", () => {
    expect(
      applySearchIntentHeuristics({
        originalQuery: `"slow rise" rye`,
        embeddingQuery: "slow rise rye",
        intent: { requiredTerms: ["rise", "rye"], intentConfidence: "high" },
      }),
    ).toMatchObject({ requiredTerms: ["rye"], requiredPhrases: ["slow rise"] });
  });

  test("adds a dropped modifier phrase only when its weight is not small", () => {
    const embeddingQuery = (weight: number) =>
      applySearchIntentHeuristics({
        originalQuery: "rye bread",
        embeddingQuery: "rye bread",
        intent: {
          phraseGroups: [{ phrase: "reduced cost", weight }],
          intentConfidence: "high",
        },
      }).embeddingQuery;
    expect(embeddingQuery(0.9)).toBe("rye bread reduced cost");
    expect(embeddingQuery(0.1)).toBe("rye bread");
  });

  test("keeps the word compression without the word after it", () => {
    expect(
      applySearchIntentHeuristics({
        originalQuery: "compression models",
        embeddingQuery: "small models",
        intent: { intentConfidence: "high" },
      }).phraseGroups,
    ).toContainEqual({ phrase: "compression", weight: 1 });
  });

  test("uses the first of two signals with the same name", () => {
    expect(
      applySearchIntentHeuristics({
        originalQuery: "rye bread",
        embeddingQuery: "rye bread",
        intent: {
          requiredTerms: ["rye"],
          anchorGroups: [
            { key: "rye", exactTerms: ["rye"], weight: 0.9 },
            { key: "Rye", exactTerms: ["grain"], weight: 0.8 },
          ],
          phraseGroups: [
            { phrase: "rye bread", weight: 0.9 },
            { phrase: "Rye bread", weight: 0.8 },
          ],
          intentConfidence: "high",
        },
      }),
    ).toMatchObject({
      anchorGroups: [{ key: "rye", exactTerms: ["rye"], weight: 0.9 }],
      phraseGroups: [{ phrase: "rye bread", weight: 0.9 }],
    });
  });

  test("stays low when nothing in the query is certain", () => {
    expect(
      applySearchIntentHeuristics({
        originalQuery: "rye",
        embeddingQuery: "rye",
        intent: { intentConfidence: "low" },
      }),
    ).toMatchInlineSnapshot(`
      {
        "embeddingQuery": "rye",
        "intentConfidence": "low",
      }
    `);
  });
});

describe("the strict text of an intent", () => {
  test("needs a high confidence and something required", () => {
    const loose = { queryTextMatchMode: "OR", strictIntentApplied: false };
    expect(
      buildStrictSearchQueryText({
        requiredTerms: ["rye"],
        intentConfidence: "medium",
      }),
    ).toEqual(loose);
    expect(buildStrictSearchQueryText({ intentConfidence: "high" })).toEqual(
      loose,
    );
  });

  test("keeps only the required words of the strongest anchors", () => {
    expect(
      buildStrictSearchQueryText({
        requiredTerms: ["rye", "bread", "oven"],
        anchorGroups: [
          { key: "rye", exactTerms: ["rye", "grain"], weight: 1 },
          { key: "bread", exactTerms: ["bread"], weight: 0.7 },
          { key: "oven", exactTerms: ["oven"], weight: 0.69 },
        ],
        intentConfidence: "high",
      }),
    ).toEqual({
      queryText: "rye bread",
      queryTextMatchMode: "OR",
      strictIntentApplied: true,
    });
  });

  test("is a web search when a phrase is required or a word excluded", () => {
    expect(
      buildStrictSearchQueryText({
        requiredTerms: ["rye"],
        requiredPhrases: ["slow rise"],
        excludedTerms: ["active yeast", "oven"],
        intentConfidence: "high",
      }),
    ).toEqual({
      queryText: `rye "slow rise" -"active yeast" -oven`,
      queryTextMatchMode: "WEBSEARCH",
      strictIntentApplied: true,
    });
    expect(
      buildStrictSearchQueryText({
        requiredTerms: ["rye"],
        excludedTerms: ["oven"],
        intentConfidence: "high",
      }),
    ).toMatchObject({
      queryText: "rye -oven",
      queryTextMatchMode: "WEBSEARCH",
    });
  });
});

describe("the concepts of keyword candidates", () => {
  const terms = ["rye", "starter", "proof", "crust", "oven"];
  const intent = {
    requiredTerms: [...terms, "video", "the"],
    intentConfidence: "high" as const,
  };

  test("are one group for each topical word of a long query", () => {
    expect(buildLexicalCandidateConceptGroups(intent)).toEqual(
      terms.map((term) => [term]),
    );
  });

  test("do not apply to a short query or to an uncertain one", () => {
    expect(
      buildLexicalCandidateConceptGroups({
        ...intent,
        requiredTerms: terms.slice(1),
      }),
    ).toBeUndefined();
    expect(
      buildLexicalCandidateConceptGroups({
        ...intent,
        intentConfidence: "medium",
      }),
    ).toBeUndefined();
  });

  test("put the strongest anchors first and drop the same concept twice", () => {
    expect(
      buildLexicalCandidateConceptGroups({
        ...intent,
        anchorGroups: [
          { key: "rye", exactTerms: ["rye", "grain"], weight: 0.8 },
          { key: "grain", exactTerms: ["grain", "rye"], weight: 0.8 },
          { key: "starter", exactTerms: ["starter", "videos"], weight: 1 },
          { key: "proof", exactTerms: ["proof"], weight: 0.9 },
          { key: "crust", exactTerms: ["crust"], weight: 0.8 },
          { key: "oven", exactTerms: ["oven"], weight: 0.8 },
          { key: "weak", exactTerms: ["rye"], weight: 0.1 },
        ],
      }),
    ).toEqual([["starter"], ["proof"], ["rye", "grain"], ["crust"], ["oven"]]);
  });
});

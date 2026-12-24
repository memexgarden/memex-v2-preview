import { describe, expect, test } from "vitest";
import {
  buildSearchMatchPlan,
  evaluateSearchMatch,
  nameKey,
  SAME_PASSAGE_KEY,
  textHasSpelling,
  tokenizeMatchText,
} from "./search-match-plan";

const planOf = (query: string) => {
  const plan = buildSearchMatchPlan(query);
  if (!plan) throw new Error(`"${query}" has no words`);
  return plan;
};
const keysOf = (query: string) => planOf(query).concepts.map(({ key }) => key);
const matches = (query: string, text: string) =>
  planOf(query).concepts.every(({ spellings }) =>
    textHasSpelling(tokenizeMatchText(text), spellings),
  );

describe("a name with its number", () => {
  test.each(["gta 6", "gta6", "GTA VI", "Gta 6"])(
    "%s asks for one thing, in any spelling",
    (query) => {
      expect(keysOf(query)).toEqual(["gta 6"]);
      for (const text of ["GTA 6 trailer", "gta6 map", "waiting for GTA VI"])
        expect(matches(query, text)).toBe(true);
    },
  );

  test("does not match the name or the number elsewhere in the text", () => {
    expect(matches("gta 6", "6 reasons why GTA is good")).toBe(false);
    expect(matches("gta 6", "GTA 5 has 6 missions")).toBe(false);
  });

  test("keeps the words around it", () => {
    expect(keysOf("gta 6 missions")).toEqual(["gta 6", "mission"]);
  });

  test("looks up the name and the joined spelling, never the number alone", () => {
    const words = planOf("gta 6").lookupText?.split(" ");
    expect(words).toEqual(expect.arrayContaining(["gta", "gta6"]));
    expect(words).not.toContain("6");
  });

  test("a decimal number is one version", () => {
    expect(matches("qwen 3.6", "Qwen 3.6 is out")).toBe(true);
    expect(matches("qwen 3.6", "Qwen 3 has 6 sizes")).toBe(false);
  });

  test("a year is a word of its own", () => {
    expect(keysOf("election 2024")).toEqual(["election", "2024"]);
  });
});

test("a query of only a number still searches for it", () => {
  expect(planOf("6").lookupText).toBe("6");
});

test("a query without words has no plan", () => {
  expect(buildSearchMatchPlan("  ")).toBeUndefined();
  expect(buildSearchMatchPlan(undefined)).toBeUndefined();
});

test("a long query keeps its own keyword query", () => {
  expect(
    planOf("article about battery storage for home solar panels").lookupText,
  ).toBeUndefined();
});

describe("evaluateSearchMatch", () => {
  const plan = planOf("gta 6 missions");
  const evaluate = (...keys: string[]) =>
    evaluateSearchMatch(plan, new Set(keys));

  test("the exact phrase is a good match", () => {
    expect(evaluate("gta 6", "mission", plan.wholePhraseKey!)).toMatchObject({
      isGoodMatch: true,
      hasWholePhrase: true,
      coverage: 1,
    });
  });

  test("all the words in one passage are a good match", () => {
    expect(evaluate("gta 6", "mission", SAME_PASSAGE_KEY)).toMatchObject({
      isGoodMatch: true,
      hasWholePhrase: false,
    });
  });

  test("all the words in different passages are not", () => {
    expect(evaluate("gta 6", "mission").isGoodMatch).toBe(false);
  });

  test("a name without its number counts for half", () => {
    expect(evaluate(nameKey("gta"))).toMatchObject({
      isGoodMatch: false,
      coverage: 0.25,
    });
  });
});

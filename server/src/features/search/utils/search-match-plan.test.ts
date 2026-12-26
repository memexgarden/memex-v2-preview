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

const lookupOf = (query: string) => planOf(query).lookupText?.split(" ").sort();

describe("a letter or number that is part of a name", () => {
  test.each([
    ["vitamin d", "Vitamin D and sleep", "Vitamin B12 deficiency"],
    ["gta v", "GTA V map", "GTA 6 trailer"],
    ["gta v", "GTA 5 map", "Grand GTA"],
    ["c++ templates", "How C++ templates work", "Notion templates"],
    ["r programming", "R programming for beginners", "Programming in Python"],
    ["8 mile", "8 Mile soundtrack", "Ran a mile today"],
    ["여행 7", "여행 7 코스", "여행 코스"],
  ])("%s matches %s and not %s", (query, same, other) => {
    expect(matches(query, same)).toBe(true);
    expect(matches(query, other)).toBe(false);
  });

  test("is not looked up on its own", () => {
    expect(lookupOf("c++ templates")).toEqual(["templates"]);
    expect(lookupOf("vitamin d deficiency")).toEqual(["deficiency", "vitamin"]);
  });
});

describe("the words that the index is asked for", () => {
  const spellingsOf = (query: string) =>
    planOf(query).concepts.flatMap(({ spellings }) => spellings.flat());

  // The index holds the words as written and stems them itself.
  test.each([
    ["hacker news", ["hacker", "news"]],
    ["how does OAuth work", ["oauth", "work"]],
    ["서울 여행", ["서울", "여행"]],
    ["ガンダム", ["ガンダム"]],
    ["Толстой", ["толстой"]],
    ["café paris", ["café", "paris"]],
    ["john's garden", ["john", "garden"]],
  ])("%s", (query, words) => {
    expect(spellingsOf(query)).toEqual(words);
    expect(matches(query, query)).toBe(true);
  });

  test.each(['"gta 6" trailer', "'gta 6' trailer", "“gta 6” trailer"])(
    "a quoted phrase keeps its own keyword query: %s",
    (query) => {
      expect(planOf(query).lookupText).toBeUndefined();
    },
  );

  test("an apostrophe is not a quote", () => {
    expect(lookupOf("bob's burgers")).toContain("burgers");
  });

  test("a word after a minus is not one that the user looks for", () => {
    expect(planOf("gta -trailer").concepts.map(({ key }) => key)).toEqual([
      "gta",
    ]);
    expect(lookupOf("gta -trailer")).toEqual(["gta"]);
  });

  test("many names with numbers do not multiply without a limit", () => {
    const { phrases } = planOf(
      "fifa17 fifa18 fifa19 fifa20 gta3 gta4 gta5 gta6",
    );
    for (const { spellings } of phrases)
      expect(spellings.length).toBeLessThanOrEqual(27);
  });
});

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
    expect(lookupOf("gta 6")).toEqual(["gta", "gta6"]);
    expect(lookupOf("gta vi missions")).toEqual(["gta", "gta6", "missions"]);
  });

  test("a decimal number is one version", () => {
    expect(matches("qwen 3.6", "Qwen 3.6 is out")).toBe(true);
    expect(matches("qwen 3.6", "Qwen 3 has 6 sizes")).toBe(false);
    expect(lookupOf("qwen 3.6")).toEqual(["qwen", "qwen3"]);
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

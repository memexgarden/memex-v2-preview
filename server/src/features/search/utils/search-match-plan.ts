import {
  preprocessSearchQuery,
  tokenizeQuery,
} from "@app/common/features/core/utils/search/search-query-text";
import {
  normalizeLexicalCoverageToken,
  normalizeTitleLightText,
} from "@app/common/features/core/utils/search/search-lexical-coverage";
import { SEARCH_STOPWORDS } from "@app/common/features/search/utils";
import { GENERIC_OPTIONAL_SEARCH_TERMS } from "@app/common/features/search/utils/search-intent-normalization";
import { QDRANT_BM25_ENGLISH_STOPWORDS } from "../../core/utils/qdrant-keyword-match";

/** Longer queries are questions, whose exact wording is rarely saved. */
export const SHORT_QUERY_MAX_CONCEPTS = 4;
/** The passages that contain every concept of the query. */
export const SAME_PASSAGE_KEY = "same passage";
const MAX_PHRASE_TOKENS = 8;
const MAX_PHRASES = 8;
const ROMAN_NUMERALS = [
  "",
  "",
  "ii",
  "iii",
  "iv",
  "v",
  "vi",
  "vii",
  "viii",
  "ix",
  "x",
  "xi",
  "xii",
  "xiii",
  "xiv",
  "xv",
  "xvi",
  "xvii",
  "xviii",
  "xix",
  "xx",
];

/**
 * One thing that the query asks for: a word, or a name with its number
 * ("gta 6"), which a text can also write as "gta6" or "gta vi".
 */
export type SearchMatchConcept = {
  key: string;
  /** Each spelling is a list of adjacent words. */
  spellings: string[][];
  /** The name without its number, which matches the topic only. */
  name?: string;
};

export type SearchMatchPlan = {
  /**
   * The keyword query of a short query: the words that say something alone, in
   * any spelling. A long query keeps its own words.
   */
  lookupText?: string;
  concepts: SearchMatchConcept[];
  /** Several concepts next to each other, in the words of the query. */
  phrases: SearchMatchConcept[];
  /** The phrase of the whole query. */
  wholePhraseKey?: string;
};

export type SearchMatchEvidence = {
  /** One passage has the exact phrase or all the words. */
  isGoodMatch: boolean;
  hasWholePhrase: boolean;
  /** The share of the concepts in the text. A name alone counts for half. */
  coverage: number;
  /** The share of the phrases that the text contains. */
  phraseShare: number;
};

export function tokenizeMatchText(text: string): string[] {
  // "3.6" is one number, not a 3 next to a 6.
  return (
    normalizeTitleLightText(text).match(
      /[\p{L}\p{M}\p{N}]+(?:(?<=\d)\.\d+)*/gu,
    ) ?? []
  ).map(normalizeLexicalCoverageToken);
}

/** A lone "6" or "b" matches every text that counts or lists something. */
const saysNothingAlone = (token: string) => /^(?:\d{1,2}|[a-z])$/.test(token);

const isContentWord = (token: string) =>
  !SEARCH_STOPWORDS.has(token) &&
  !GENERIC_OPTIONAL_SEARCH_TERMS.has(token) &&
  !QDRANT_BM25_ENGLISH_STOPWORDS.has(token);

function versionedConcept(name: string, version: string): SearchMatchConcept {
  const fromRoman = ROMAN_NUMERALS.indexOf(version);
  const number = fromRoman > 0 ? String(fromRoman) : version;
  const roman = ROMAN_NUMERALS[Number(number)];
  return {
    key: `${name} ${number}`,
    name,
    spellings: [
      [name, number],
      [`${name}${number}`],
      ...(roman ? [[name, roman]] : []),
    ],
  };
}

const isShortNumber = (token: string | undefined): boolean =>
  /^\d{1,2}$/.test(token ?? "");

function isVersion(token: string | undefined): token is string {
  if (!token) return false;
  // A year stands alone, and "v" and "x" are more often letters than numbers.
  return (
    /^\d{1,3}(?:\.\d+)*$/.test(token) ||
    (token.length > 1 && ROMAN_NUMERALS.includes(token))
  );
}

function buildConcepts(tokens: string[]): SearchMatchConcept[] {
  const concepts: SearchMatchConcept[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const next = tokens[index + 1];
    const joined = /^([a-z]{3,})(\d{1,2}(?:\.\d+)*)$/.exec(token);
    if (joined) {
      const isDecimal = !joined[2].includes(".") && isShortNumber(next);
      concepts.push(
        versionedConcept(
          joined[1],
          isDecimal ? `${joined[2]}.${next}` : joined[2],
        ),
      );
      if (isDecimal) index += 1;
    } else if (
      /^[a-z]{2,}$/.test(token) &&
      isContentWord(token) &&
      isVersion(next)
    ) {
      // "3.6" arrives as two numbers after its punctuation is removed.
      const minor = tokens[index + 2];
      const isDecimal = isShortNumber(next) && isShortNumber(minor);
      concepts.push(
        versionedConcept(token, isDecimal ? `${next}.${minor}` : next),
      );
      index += isDecimal ? 2 : 1;
    } else {
      concepts.push({ key: token, spellings: [[token]] });
    }
  }
  return concepts;
}

const joinConcepts = (concepts: SearchMatchConcept[]): SearchMatchConcept => ({
  key: `"${concepts.map(({ key }) => key).join(" ")}"`,
  spellings: concepts.reduce<string[][]>(
    (joined, { spellings }) =>
      joined.flatMap((before) =>
        spellings.map((spelling) => [...before, ...spelling]),
      ),
    [[]],
  ),
});

const uniqueByKey = (concepts: SearchMatchConcept[]): SearchMatchConcept[] => [
  ...new Map(concepts.map((concept) => [concept.key, concept])).values(),
];

/** What a saved text must contain to match an ordinary search query. */
export function buildSearchMatchPlan(
  query: string | undefined,
): SearchMatchPlan | undefined {
  const queryWords = tokenizeQuery(preprocessSearchQuery(query ?? "")).map(
    ({ term }) => term,
  );
  const tokens = queryWords.flatMap(tokenizeMatchText);
  const queryConcepts = buildConcepts(tokens);
  const contentConcepts = queryConcepts.filter(({ key }) => isContentWord(key));
  const meaningful = contentConcepts.filter(
    ({ key }) => !saysNothingAlone(key),
  );
  const concepts = uniqueByKey(
    [meaningful, contentConcepts, queryConcepts].find(
      (candidates) => candidates.length > 0,
    ) ?? [],
  );
  if (concepts.length === 0) return undefined;

  const lookupWords = new Set(
    queryWords
      .map((word) => word.toLowerCase())
      .filter((word) => meaningful.length === 0 || !saysNothingAlone(word)),
  );
  for (const { spellings } of concepts) {
    if (spellings.length === 1) continue;
    const [[name], [joined], roman] = spellings;
    if (roman) lookupWords.delete(roman[1]);
    lookupWords.add(name).add(joined);
  }

  const wholePhrase =
    queryConcepts.length > 1 && tokens.length <= MAX_PHRASE_TOKENS
      ? joinConcepts(queryConcepts)
      : undefined;
  const conceptKeys = new Set(concepts.map(({ key }) => key));
  const pairs = queryConcepts.slice(1).flatMap((second, index) => {
    const first = queryConcepts[index];
    return conceptKeys.has(first.key) && conceptKeys.has(second.key)
      ? [joinConcepts([first, second])]
      : [];
  });
  return {
    ...(concepts.length <= SHORT_QUERY_MAX_CONCEPTS
      ? { lookupText: [...lookupWords].join(" ") }
      : {}),
    concepts,
    phrases: uniqueByKey([
      ...(wholePhrase ? [wholePhrase] : []),
      ...pairs,
    ]).slice(0, MAX_PHRASES),
    ...(wholePhrase ? { wholePhraseKey: wholePhrase.key } : {}),
  };
}

/** Whether the words of one spelling stand next to each other in the text. */
export function textHasSpelling(
  textTokens: string[],
  spellings: string[][],
): boolean {
  return spellings.some((spelling) => {
    const words = spelling.map(normalizeLexicalCoverageToken);
    return textTokens.some((_, start) =>
      words.every((word, offset) => textTokens[start + offset] === word),
    );
  });
}

/** The evidence for a name without its number. */
export const nameKey = (name: string) => `name: ${name}`;

export function evaluateSearchMatch(
  plan: SearchMatchPlan,
  coveredKeys: ReadonlySet<string>,
): SearchMatchEvidence {
  let covered = 0;
  for (const { key, name } of plan.concepts) {
    if (coveredKeys.has(key)) covered += 1;
    else if (name && coveredKeys.has(nameKey(name))) covered += 0.5;
  }
  const matchedPhrases = plan.phrases.filter(({ key }) =>
    coveredKeys.has(key),
  ).length;
  const isSamePassage = coveredKeys.has(SAME_PASSAGE_KEY);
  const hasWholePhrase = plan.wholePhraseKey
    ? coveredKeys.has(plan.wholePhraseKey)
    : isSamePassage;
  return {
    isGoodMatch: hasWholePhrase || isSamePassage,
    hasWholePhrase,
    coverage: covered / plan.concepts.length,
    phraseShare:
      plan.phrases.length > 0 ? matchedPhrases / plan.phrases.length : 0,
  };
}

import { normalizeLexicalCoverageToken } from "@app/common/features/core/utils/search/search-lexical-coverage";
import { tokenizeQuery } from "@app/common/features/core/utils/search/search-query-text";
import { SEARCH_STOPWORDS } from "@app/common/features/search/utils";
import { GENERIC_OPTIONAL_SEARCH_TERMS } from "@app/common/features/search/utils/search-intent-normalization";
import { QDRANT_BM25_ENGLISH_STOPWORDS } from "../../core/utils/qdrant-keyword-match";

/** Longer queries are questions, whose exact wording is rarely saved. */
export const SHORT_QUERY_MAX_CONCEPTS = 4;
/** The passages that contain every concept of the query. */
export const SAME_PASSAGE_KEY = "same passage";
const MAX_PHRASE_TOKENS = 8;
const MAX_PHRASES = 8;
const MAX_PHRASE_SPELLINGS = 27;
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

/** The lower-case words of a text as written. "3.6" is one word. */
function splitWords(text: string): string[] {
  return (
    text
      .toLowerCase()
      .normalize("NFC")
      // "john's" and "john" are one word, and the "s" is not a word.
      .replace(/(?<=\p{L})['’](?:s|t|d|m|ll|re|ve)(?!\p{L})/gu, "")
      .match(/[\p{L}\p{M}\p{N}]+(?:(?<=\d)\.\d+)*/gu) ?? []
  );
}

export const tokenizeMatchText = (text: string): string[] =>
  splitWords(text).map(normalizeLexicalCoverageToken);

/** A lone "6" or "b" matches every text that counts or lists something. */
const saysNothingAlone = (word: string) => /^(?:\d{1,2}|[a-z])$/.test(word);

const isContentWord = (word: string) =>
  !SEARCH_STOPWORDS.has(word) &&
  !GENERIC_OPTIONAL_SEARCH_TERMS.has(word) &&
  !QDRANT_BM25_ENGLISH_STOPWORDS.has(word);

const isTopicWord = (word: string | undefined): word is string =>
  word != null && !saysNothingAlone(word) && isContentWord(word);

/** A letter that is part of a name, as in "vitamin d". "A" and "I" are words. */
const isNameLetter = (word: string) => /^[b-hj-z]$/.test(word);

const isShortNumber = (word: string | undefined): word is string =>
  /^\d{1,2}$/.test(word ?? "");

// A year stands alone.
const isVersion = (word: string | undefined): word is string =>
  word != null &&
  (/^\d{1,3}(?:\.\d+)*$/.test(word) || ROMAN_NUMERALS.includes(word));

const wordConcept = (word: string): SearchMatchConcept => ({
  key: normalizeLexicalCoverageToken(word),
  spellings: [[word]],
});

function versionedConcept(name: string, version: string): SearchMatchConcept {
  const fromRoman = ROMAN_NUMERALS.indexOf(version);
  const number = fromRoman > 0 ? String(fromRoman) : version;
  const roman = ROMAN_NUMERALS[Number(number)];
  return {
    key: `${normalizeLexicalCoverageToken(name)} ${number}`,
    name,
    spellings: [
      [name, number],
      [`${name}${number}`],
      ...(roman ? [[name, roman]] : []),
    ],
  };
}

/** A letter next to its name: "vitamin d", "c++ templates". */
const letteredConcept = (name: string, letter: string): SearchMatchConcept => ({
  key: `${normalizeLexicalCoverageToken(name)} ${letter}`,
  name,
  spellings: [
    [name, letter],
    [letter, name],
  ],
});

function buildConcepts(words: string[]): SearchMatchConcept[] {
  const concepts: SearchMatchConcept[] = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const next = words[index + 1];
    const afterNext = words[index + 2];
    const joined = /^([a-z]{3,})(\d{1,2}(?:\.\d+)*)$/.exec(word);
    if (joined) {
      // "3.6" arrives as two numbers after its punctuation is removed.
      const isDecimal = !joined[2].includes(".") && isShortNumber(next);
      concepts.push(
        versionedConcept(
          joined[1],
          isDecimal ? `${joined[2]}.${next}` : joined[2],
        ),
      );
      if (isDecimal) index += 1;
    } else if (isTopicWord(word) && isVersion(next)) {
      const isDecimal = isShortNumber(next) && isShortNumber(afterNext);
      concepts.push(
        versionedConcept(word, isDecimal ? `${next}.${afterNext}` : next),
      );
      index += isDecimal ? 2 : 1;
    } else if (isTopicWord(word) && next != null && isNameLetter(next)) {
      concepts.push(letteredConcept(word, next));
      index += 1;
    } else if (
      isTopicWord(next) &&
      !isVersion(afterNext) &&
      (isNameLetter(word) || isShortNumber(word))
    ) {
      concepts.push(
        isNameLetter(word)
          ? letteredConcept(next, word)
          : {
              key: `${word} ${normalizeLexicalCoverageToken(next)}`,
              name: next,
              spellings: [[word, next]],
            },
      );
      index += 1;
    } else {
      concepts.push(wordConcept(word));
    }
  }
  return concepts;
}

const joinConcepts = (concepts: SearchMatchConcept[]): SearchMatchConcept => ({
  key: `"${concepts.map(({ key }) => key).join(" ")}"`,
  spellings: concepts.reduce<string[][]>(
    (joined, { spellings }) =>
      joined
        .flatMap((before) =>
          spellings.map((spelling) => [...before, ...spelling]),
        )
        .slice(0, MAX_PHRASE_SPELLINGS),
    [[]],
  ),
});

const uniqueByKey = (concepts: SearchMatchConcept[]): SearchMatchConcept[] => [
  ...new Map(concepts.map((concept) => [concept.key, concept])).values(),
];

const hasQuotedPhrase = (text: string) =>
  /[“”]/.test(text) || tokenizeQuery(text).some(({ quoted }) => quoted);

/** What a saved text must contain to match an ordinary search query. */
export function buildSearchMatchPlan(
  query: string | undefined,
): SearchMatchPlan | undefined {
  // A word after a minus is one that the user does not want.
  const text = (query ?? "").replace(/(?<=^|\s)-\S+/g, " ");
  const words = splitWords(text);
  const queryConcepts = buildConcepts(words);
  const contentConcepts = queryConcepts.filter(
    ({ spellings }) =>
      spellings[0].length > 1 || isContentWord(spellings[0][0]),
  );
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
    words.filter((word) => meaningful.length === 0 || !saysNothingAlone(word)),
  );
  for (const { spellings } of concepts) {
    for (const spelling of spellings) {
      for (const word of spelling) {
        // The number of a name, in any form.
        if (spelling.length > 1 && isVersion(word)) lookupWords.delete(word);
        else if (!saysNothingAlone(word)) lookupWords.add(word.split(".")[0]);
      }
    }
  }

  const wholePhrase =
    queryConcepts.length > 1 && words.length <= MAX_PHRASE_TOKENS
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
    // A quoted phrase is looked up as the user wrote it.
    ...(concepts.length <= SHORT_QUERY_MAX_CONCEPTS && !hasQuotedPhrase(text)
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
  /** How much each concept says, by its key. */
  weights: ReadonlyMap<string, number> = new Map(),
): SearchMatchEvidence {
  let covered = 0;
  let total = 0;
  for (const { key, name } of plan.concepts) {
    const weight = weights.get(key) ?? 1;
    total += weight;
    if (coveredKeys.has(key)) covered += weight;
    else if (name && coveredKeys.has(nameKey(name))) covered += weight / 2;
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
    coverage: covered / total,
    phraseShare:
      plan.phrases.length > 0 ? matchedPhrases / plan.phrases.length : 0,
  };
}

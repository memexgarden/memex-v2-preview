import {
  DEFAULT_SEARCH_LIMIT,
  MEMORY_SEARCH_LIMIT,
} from "@app/common/features/search/logic/constants";
import type { SearchQueryTextMatchMode } from "../types";

export const MIN_SEARCH_RERANK_TERM_COUNT = 4;
export const EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY =
  "memex:experimental-coverage-ranking";

const CONVERSATIONAL_SEARCH_PATTERNS = [
  /\bshow me\b/i,
  /\bfind me\b/i,
  /\blooking for\b/i,
  /\blook for\b/i,
  /\bi saved\b/i,
  /\bi bookmarked\b/i,
  /\bbookmarked\b/i,
  /\bive seen\b/i,
  /\bi've seen\b/i,
  /\bi saw\b/i,
  /\bthe one\b/i,
  /^\s*(that|this|these|those)\b/i,
];

export const SEARCH_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "about",
  "bookmarked",
  "but",
  "for",
  "find",
  "i",
  "i've",
  "ive",
  "from",
  "in",
  "look",
  "looking",
  "me",
  "my",
  "not",
  "of",
  "on",
  "or",
  "saved",
  "saw",
  "seen",
  "show",
  "the",
  "that",
  "these",
  "this",
  "those",
  "to",
  "use",
  "using",
  "ve",
  "with",
]);

const MEMORY_QUERY_PATTERNS = [
  /\bi\s+(saved|bookmarked|saw|read|watched|remember)\b/i,
  /\bmy\s+(annotation\s+)?note\b/i,
  /\bmy\s+(saved\s+)?highlight\b/i,
  /\b(saved\s+)?note\s+(attached|about|comparing|from|where|with)\b/i,
  /\b(saved\s+)?highlight\s+(attached|about|comparing|from|where|with)\b/i,
  /\bthe\s+note\s+(attached|about|comparing|from|where|with)\b/i,
  /\bthe\s+highlight\s+(attached|about|comparing|from|where|with)\b/i,
  /\bthe\s+(post|thing|one|item)\s+(about|where|that|with)\b/i,
  /\bthat\s+(post|thing|one|item)\b/i,
  /\b(which\s+)?(saved|bookmarked)\s+(post|thing|item|thread)\b/i,
  /\bthe\s+.+\b(trick|take|thread)\b/i,
];

export function isMemoryStyleSearchQuery(query?: string): boolean {
  if (!query?.trim()) {
    return false;
  }

  return MEMORY_QUERY_PATTERNS.some((pattern) => pattern.test(query));
}

export function getSearchResultPageSize(query?: string): number {
  return isMemoryStyleSearchQuery(query)
    ? MEMORY_SEARCH_LIMIT
    : DEFAULT_SEARCH_LIMIT;
}

export function isSearchStopword(term: string): boolean {
  return SEARCH_STOPWORDS.has(term.toLowerCase());
}

export function preprocessSearchQuery(query: string): string {
  return query
    .replace(/[^\p{L}\p{M}\p{N}\s"']/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((term) => term.length > 0)
    .join(" ");
}

export function formatWebsearchOperand(value: string): string {
  return /\s/.test(value) ? `"${value}"` : value;
}

export function tokenizeQuery(
  query: string,
): { term: string; quoted: boolean }[] {
  const terms: { term: string; quoted: boolean }[] = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = regex.exec(query)) !== null) {
    if (match[1] !== undefined && match[1].length > 0) {
      terms.push({ term: match[1], quoted: true });
    } else if (match[2] !== undefined && match[2].length > 0) {
      terms.push({ term: match[2], quoted: true });
    } else if (match[3] !== undefined && match[3].length > 0) {
      const term = match[3].replace(/^["']|["']$/g, "");
      if (term.length > 0) {
        terms.push({ term, quoted: false });
      }
    }
  }
  return terms;
}

export function buildSearchQueryText(
  query: string,
  matchMode: SearchQueryTextMatchMode = "OR",
): string {
  if (matchMode === "WEBSEARCH") {
    return query.trim();
  }

  if (matchMode === "AND") {
    return preprocessSearchQuery(query);
  }

  return tokenizeQuery(preprocessSearchQuery(query))
    .map(({ term }) => formatWebsearchOperand(term))
    .join(" OR ");
}

export function countSearchQueryTerms(query: string): number {
  let count = 0;

  for (const token of tokenizeQuery(query)) {
    const cleanedTerm = preprocessSearchQuery(token.term);
    if (cleanedTerm.length === 0) {
      continue;
    }

    if (token.quoted) {
      count += 1;
      continue;
    }

    count += cleanedTerm.split(/\s+/).filter(Boolean).length;
  }

  return count;
}

export function isLikelyNaturalLanguageSearchQuery(query: string): boolean {
  const trimmedQuery = query.trim();
  if (trimmedQuery.length === 0) {
    return false;
  }

  if (countSearchQueryTerms(trimmedQuery) >= MIN_SEARCH_RERANK_TERM_COUNT) {
    return true;
  }

  return CONVERSATIONAL_SEARCH_PATTERNS.some((pattern) =>
    pattern.test(trimmedQuery),
  );
}

export function shouldEnableSearchRerank(query?: string): boolean {
  return Boolean(query?.trim());
}

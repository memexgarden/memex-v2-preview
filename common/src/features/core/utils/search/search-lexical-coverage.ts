import type {
  SearchAnchorGroup,
  SearchQueryTextMatchMode,
  SearchRewriteClassification,
} from "@app/common/features/search/types";

const SEARCH_PRE_PAGINATION_COVERAGE_MODE = "canonical_chunks_v1";
export const SEARCH_PRE_PAGINATION_COVERAGE_MIN_TERMS = 5;

export type SearchPrePaginationCoverageConfig = {
  internalCoverageMode: typeof SEARCH_PRE_PAGINATION_COVERAGE_MODE;
  internalCoverageTerms: string[];
};

const TITLE_LIGHT_STOP_WORDS = new Set([
  "about",
  "after",
  "again",
  "also",
  "and",
  "are",
  "but",
  "can",
  "did",
  "does",
  "for",
  "from",
  "had",
  "has",
  "have",
  "how",
  "into",
  "not",
  "that",
  "the",
  "this",
  "was",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
  "you",
]);
const TITLE_LIGHT_GENERIC_TERMS = new Set([
  "discuss",
  "discussing",
  "discussion",
  "discussions",
  "people",
  "post",
  "posted",
  "posts",
  "talk",
  "talked",
  "talking",
  "talks",
  "thing",
  "things",
  "tweet",
  "tweets",
  "video",
  "videos",
]);

export function normalizeTitleLightText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

function getTitleLightQueryTerms(query?: string): string[] {
  const normalizedQuery = normalizeTitleLightText(query ?? "");
  const seenTerms = new Set<string>();

  for (const term of normalizedQuery.match(/[a-z0-9]+/g) ?? []) {
    if (
      term.length < 3 ||
      TITLE_LIGHT_STOP_WORDS.has(term) ||
      TITLE_LIGHT_GENERIC_TERMS.has(term)
    ) {
      continue;
    }
    seenTerms.add(term);
  }

  return [...seenTerms];
}

export function normalizeLexicalCoverageToken(value: string): string {
  const normalized = normalizeTitleLightText(value);

  if (
    normalized.length > 3 &&
    normalized.endsWith("s") &&
    !/(?:ss|us|is)$/.test(normalized)
  ) {
    return normalized.slice(0, -1);
  }
  return normalized;
}

export function getLexicalCoverageTerms(query?: string): string[] {
  return [
    ...new Set(
      getTitleLightQueryTerms(query).map(normalizeLexicalCoverageToken),
    ),
  ];
}

export function getSearchPrePaginationCoverageConfig(params: {
  query?: string;
  matchMode: SearchQueryTextMatchMode;
  sortBy?: string;
  rewriteClassification?: SearchRewriteClassification;
  anchorGroups?: SearchAnchorGroup[];
  peopleSearchTerms?: string[];
}): SearchPrePaginationCoverageConfig | undefined {
  const hasEffectiveAnchorGroups = (params.anchorGroups?.length ?? 0) > 0;
  const hasPeopleSearchTerms = (params.peopleSearchTerms?.length ?? 0) > 0;

  if (
    params.matchMode !== "OR" ||
    params.sortBy != null ||
    hasEffectiveAnchorGroups ||
    hasPeopleSearchTerms
  ) {
    return undefined;
  }

  const internalCoverageTerms = getLexicalCoverageTerms(params.query);
  if (internalCoverageTerms.length < SEARCH_PRE_PAGINATION_COVERAGE_MIN_TERMS) {
    return undefined;
  }

  return {
    internalCoverageMode: SEARCH_PRE_PAGINATION_COVERAGE_MODE,
    internalCoverageTerms,
  };
}

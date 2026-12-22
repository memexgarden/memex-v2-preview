import type { SearchAnchorGroup, SearchPhraseGroup } from "../types";
import { preprocessSearchQuery } from "@app/common/features/core/utils/search/search-query-text";

export const GENERIC_OPTIONAL_SEARCH_TERMS = new Set([
  "app",
  "apps",
  "application",
  "applications",
  "ask",
  "asked",
  "asking",
  "article",
  "articles",
  "content",
  "contents",
  "discuss",
  "discussed",
  "discussing",
  "discussion",
  "discussions",
  "doc",
  "docs",
  "document",
  "documents",
  "item",
  "items",
  "note",
  "notes",
  "page",
  "pages",
  "people",
  "post",
  "posts",
  "site",
  "sites",
  "stuff",
  "talk",
  "talked",
  "talking",
  "talks",
  "thing",
  "things",
  "trick",
  "tricks",
  "tweet",
  "tweets",
  "update",
  "updates",
  "video",
  "videos",
  "website",
  "websites",
]);

export const DEFAULT_SEARCH_ANCHOR_WEIGHT = 1;
export const MAX_SECONDARY_SEARCH_ANCHOR_WEIGHT = 0.55;
export const MAX_SEARCH_SIGNAL_GROUPS = 10;

export function normalizeStructuredIntentValues(values?: string[]): string[] {
  if (!Array.isArray(values)) {
    return [];
  }

  const normalized = values
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .map((value) => preprocessSearchQuery(value).toLowerCase())
    .filter((value) => value.length > 0);

  return [...new Set(normalized)];
}

function normalizeSearchAnchorWeight(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : Number.NaN;

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SEARCH_ANCHOR_WEIGHT;
  }

  return Math.min(parsed, 1);
}

export function normalizeAnchorGroups(
  anchorGroups?: SearchAnchorGroup[],
): SearchAnchorGroup[] {
  if (!Array.isArray(anchorGroups)) {
    return [];
  }

  const normalizedGroups: SearchAnchorGroup[] = [];
  const seenKeys = new Set<string>();

  for (const anchorGroup of anchorGroups) {
    if (!anchorGroup || typeof anchorGroup !== "object") {
      continue;
    }

    const exactTerms = normalizeStructuredIntentValues(anchorGroup.exactTerms);
    const keyCandidate = preprocessSearchQuery(anchorGroup.key ?? "")
      .toLowerCase()
      .trim();
    const key = keyCandidate.length > 0 ? keyCandidate : exactTerms[0];

    if (!key || exactTerms.length === 0 || seenKeys.has(key)) {
      continue;
    }

    normalizedGroups.push({
      key,
      exactTerms,
      weight: normalizeSearchAnchorWeight(anchorGroup.weight),
    });
    seenKeys.add(key);
  }

  return normalizedGroups;
}

export function normalizePhraseGroups(
  phraseGroups?: SearchPhraseGroup[],
): SearchPhraseGroup[] {
  if (!Array.isArray(phraseGroups)) {
    return [];
  }

  const normalizedGroups: SearchPhraseGroup[] = [];
  const seenPhrases = new Set<string>();

  for (const phraseGroup of phraseGroups) {
    if (!phraseGroup || typeof phraseGroup !== "object") {
      continue;
    }

    const phrase = preprocessSearchQuery(phraseGroup.phrase ?? "")
      .toLowerCase()
      .trim();
    if (!phrase || seenPhrases.has(phrase)) {
      continue;
    }

    normalizedGroups.push({
      phrase,
      weight: normalizeSearchAnchorWeight(phraseGroup.weight),
    });
    seenPhrases.add(phrase);
  }

  return normalizedGroups;
}

export function normalizeSearchTokens(text: string): string[] {
  const normalizedText = preprocessSearchQuery(text).toLowerCase();

  if (normalizedText.length === 0) {
    return [];
  }

  return normalizedText.split(/\s+/).filter(Boolean);
}

export function orderSearchTerms(params: {
  terms: string[];
  preferredOrders: string[][];
}): string[] {
  const termSet = new Set(params.terms);
  const orderedTerms: string[] = [];
  const seen = new Set<string>();

  for (const preferredOrder of params.preferredOrders) {
    for (const term of preferredOrder) {
      if (termSet.has(term) && !seen.has(term)) {
        orderedTerms.push(term);
        seen.add(term);
      }
    }
  }

  for (const term of params.terms) {
    if (!seen.has(term)) {
      orderedTerms.push(term);
      seen.add(term);
    }
  }

  return orderedTerms;
}

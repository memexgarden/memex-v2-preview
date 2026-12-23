import type { SearchAnchorGroup, SearchPhraseGroup } from "../types";
import { SEARCH_STOPWORDS } from "./index";
import {
  preprocessSearchQuery,
  tokenizeQuery,
} from "@app/common/features/core/utils/search/search-query-text";
import {
  GENERIC_OPTIONAL_SEARCH_TERMS,
  normalizeSearchTokens,
  MAX_SEARCH_SIGNAL_GROUPS,
  DEFAULT_SEARCH_ANCHOR_WEIGHT,
  MAX_SECONDARY_SEARCH_ANCHOR_WEIGHT,
  orderSearchTerms,
} from "./search-intent-normalization";
import { MIN_MODIFIER_SEARCH_PHRASE_WEIGHT } from "./search-signal-groups";

const MODIFIER_SEARCH_PHRASE_TERMS = new Set([
  "cheaper",
  "compress",
  "compressed",
  "compressing",
  "compression",
  "cost",
  "costs",
  "faster",
  "less",
  "lower",
  "reduced",
  "reduces",
  "reducing",
  "reduction",
  "speedup",
]);

const EXPLICIT_MODIFIER_SEARCH_TERMS = new Set([
  "cheaper",
  "compression",
  "faster",
  "less",
  "lower",
]);

export function extractQuotedSearchPhrases(query: string): string[] {
  return tokenizeQuery(query)
    .filter((token) => token.quoted)
    .map((token) => preprocessSearchQuery(token.term).toLowerCase())
    .filter((token) => token.length > 0);
}

export function extractHeuristicAnchorPhrases(params: {
  originalQuery: string;
}): string[] {
  const phrases = new Set<string>();
  const tokens = tokenizeQuery(params.originalQuery).flatMap((token) =>
    token.quoted
      ? []
      : preprocessSearchQuery(token.term)
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean),
  );

  for (let index = 0; index < tokens.length - 1; index += 1) {
    const firstToken = tokens[index];
    const secondToken = tokens[index + 1];
    if (
      SEARCH_STOPWORDS.has(firstToken) ||
      SEARCH_STOPWORDS.has(secondToken) ||
      GENERIC_OPTIONAL_SEARCH_TERMS.has(firstToken) ||
      GENERIC_OPTIONAL_SEARCH_TERMS.has(secondToken)
    ) {
      continue;
    }

    phrases.add(`${firstToken} ${secondToken}`);
  }

  return [...phrases];
}

export function buildLiteralSearchEvidence(query: string): {
  anchorGroups: SearchAnchorGroup[];
  phraseGroups: SearchPhraseGroup[];
} {
  const tokens = normalizeSearchTokens(query);
  const anchorTokens = tokens.filter(
    (token) =>
      !SEARCH_STOPWORDS.has(token) && !GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
  );
  const uniqueAnchorTokens = [...new Set(anchorTokens)].slice(
    0,
    MAX_SEARCH_SIGNAL_GROUPS,
  );
  const anchorGroups = uniqueAnchorTokens.map((token) => ({
    key: token,
    exactTerms: [token],
    weight: DEFAULT_SEARCH_ANCHOR_WEIGHT,
  }));

  const phraseCandidates = new Set<string>();
  const quotedPhrases = extractQuotedSearchPhrases(query);
  for (const phrase of quotedPhrases) {
    phraseCandidates.add(phrase);
  }

  if (
    tokens.length >= 2 &&
    tokens.length <= MAX_SEARCH_SIGNAL_GROUPS &&
    uniqueAnchorTokens.length >= 2
  ) {
    phraseCandidates.add(tokens.join(" "));
  }

  for (const phrase of extractHeuristicAnchorPhrases({
    originalQuery: query,
  })) {
    phraseCandidates.add(phrase);
  }

  const phraseGroups = [...phraseCandidates]
    .slice(0, MAX_SEARCH_SIGNAL_GROUPS)
    .map((phrase) => ({
      phrase,
      weight: quotedPhrases.includes(phrase)
        ? DEFAULT_SEARCH_ANCHOR_WEIGHT
        : phrase === tokens.join(" ")
          ? DEFAULT_SEARCH_ANCHOR_WEIGHT
          : MAX_SECONDARY_SEARCH_ANCHOR_WEIGHT,
    }));

  return {
    anchorGroups,
    phraseGroups,
  };
}

export function preserveDroppedModifierPhrasesInEmbeddingQuery(params: {
  embeddingQuery: string;
  phraseGroups: SearchPhraseGroup[];
}): string {
  const embeddingQuery = params.embeddingQuery.trim();
  if (embeddingQuery.length === 0 || params.phraseGroups.length === 0) {
    return embeddingQuery;
  }

  const embeddingTokens = new Set(normalizeSearchTokens(embeddingQuery));
  const normalizedEmbeddingQuery =
    preprocessSearchQuery(embeddingQuery).toLowerCase();
  const phrasesToPreserve: string[] = [];

  for (const phraseGroup of params.phraseGroups) {
    if (phraseGroup.weight < MIN_MODIFIER_SEARCH_PHRASE_WEIGHT) {
      continue;
    }

    const phrase = preprocessSearchQuery(phraseGroup.phrase).toLowerCase();
    const phraseTokens = normalizeSearchTokens(phrase);
    const hasModifierTerm = phraseTokens.some((token) =>
      MODIFIER_SEARCH_PHRASE_TERMS.has(token),
    );
    const hasDroppedTerm = phraseTokens.some(
      (token) => !embeddingTokens.has(token),
    );

    if (
      !hasModifierTerm ||
      !hasDroppedTerm ||
      normalizedEmbeddingQuery.includes(phrase)
    ) {
      continue;
    }

    phrasesToPreserve.push(phrase);
    for (const token of phraseTokens) {
      embeddingTokens.add(token);
    }
  }

  return phrasesToPreserve.length > 0
    ? `${embeddingQuery} ${phrasesToPreserve.join(" ")}`
    : embeddingQuery;
}

export function extractExplicitModifierSearchPhrases(query: string): string[] {
  const tokens = normalizeSearchTokens(query);
  const phrases: string[] = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!EXPLICIT_MODIFIER_SEARCH_TERMS.has(token)) {
      continue;
    }

    const nextToken = tokens[index + 1];
    const phrase =
      token === "compression" ||
      !nextToken ||
      SEARCH_STOPWORDS.has(nextToken) ||
      GENERIC_OPTIONAL_SEARCH_TERMS.has(nextToken)
        ? token
        : `${token} ${nextToken}`;

    if (!phrases.includes(phrase)) {
      phrases.push(phrase);
    }
  }

  return phrases;
}

export function preserveExplicitModifierSearchPhrases(params: {
  embeddingQuery: string;
  phrases: string[];
  preferredOrder: string[];
}): string {
  const originalEmbeddingTokens = normalizeSearchTokens(params.embeddingQuery);
  const embeddingTokens = new Set(originalEmbeddingTokens);
  let changed = false;

  for (const phrase of params.phrases) {
    const phraseTokens = normalizeSearchTokens(phrase);
    if (phraseTokens.every((token) => embeddingTokens.has(token))) {
      continue;
    }

    changed = true;
    for (const token of phraseTokens) {
      embeddingTokens.add(token);
    }
  }

  if (!changed) {
    return params.embeddingQuery.trim();
  }

  return orderSearchTerms({
    terms: [...embeddingTokens],
    preferredOrders: [params.preferredOrder, originalEmbeddingTokens],
  }).join(" ");
}

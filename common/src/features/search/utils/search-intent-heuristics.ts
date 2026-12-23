import type { StructuredSearchIntent } from "../types";
import {
  normalizeStructuredIntentValues,
  normalizeSearchTokens,
  GENERIC_OPTIONAL_SEARCH_TERMS,
  normalizeAnchorGroups,
  normalizePhraseGroups,
  orderSearchTerms,
} from "./search-intent-normalization";
import {
  extractQuotedSearchPhrases,
  extractHeuristicAnchorPhrases,
  extractExplicitModifierSearchPhrases,
  preserveExplicitModifierSearchPhrases,
  preserveDroppedModifierPhrasesInEmbeddingQuery,
} from "./search-query-phrases";
import { SEARCH_STOPWORDS } from "./index";
import {
  NON_OVERLAPPING_HEURISTIC_PHRASE_WEIGHT,
  resolveFinalPhraseGroups,
  resolveFinalAnchorGroups,
} from "./search-signal-groups";

export interface HeuristicSearchIntentResult extends StructuredSearchIntent {
  embeddingQuery: string;
}

/**
 * Bump when deterministic search intent cleanup changes ranking semantics.
 */
export const SEARCH_INTENT_HEURISTICS_VERSION = "search-intent-heuristics-v12";

export function applySearchIntentHeuristics(params: {
  originalQuery: string;
  embeddingQuery: string;
  intent: StructuredSearchIntent;
}): HeuristicSearchIntentResult {
  const excludedTerms = normalizeStructuredIntentValues(
    params.intent.excludedTerms,
  );
  const excludedTermTokens = new Set(
    excludedTerms.flatMap((term) => normalizeSearchTokens(term)),
  );
  const modelOptionalTerms = normalizeStructuredIntentValues(
    params.intent.optionalTerms,
  ).filter(
    (term) =>
      !normalizeSearchTokens(term).some((token) =>
        excludedTermTokens.has(token),
      ),
  );
  const requiredTerms = new Set(
    normalizeStructuredIntentValues(params.intent.requiredTerms).filter(
      (term) =>
        !normalizeSearchTokens(term).some((token) =>
          excludedTermTokens.has(token),
        ),
    ),
  );
  const modelRequiredPhrases = normalizeStructuredIntentValues(
    params.intent.requiredPhrases,
  );
  const requiredPhrases = new Set(
    normalizeStructuredIntentValues(params.intent.requiredPhrases),
  );
  const optionalTerms = new Set(modelOptionalTerms);
  for (const requiredTerm of requiredTerms) {
    const requiredTermTokens = normalizeSearchTokens(requiredTerm);
    if (
      requiredTermTokens.length > 0 &&
      requiredTermTokens.every((token) =>
        GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
      )
    ) {
      requiredTerms.delete(requiredTerm);
      optionalTerms.add(requiredTerm);
    }
  }
  const existingAnchorGroups = normalizeAnchorGroups(
    params.intent.anchorGroups,
  );
  const existingPhraseGroups = normalizePhraseGroups(
    params.intent.phraseGroups,
  );

  const quotedPhrases = extractQuotedSearchPhrases(params.originalQuery);
  const quotedPhraseSet = new Set(quotedPhrases);
  const heuristicAnchorPhrases = extractHeuristicAnchorPhrases({
    originalQuery: params.originalQuery,
  });
  const explicitModifierPhrases = extractExplicitModifierSearchPhrases(
    params.originalQuery,
  );

  for (const phrase of modelRequiredPhrases) {
    if (!quotedPhraseSet.has(phrase)) {
      requiredPhrases.delete(phrase);
      for (const token of normalizeSearchTokens(phrase)) {
        requiredTerms.add(token);
      }
    }
  }

  const originalTokens = normalizeSearchTokens(params.originalQuery);
  const originalAnchorTokens = originalTokens.filter(
    (token) =>
      !SEARCH_STOPWORDS.has(token) &&
      !GENERIC_OPTIONAL_SEARCH_TERMS.has(token) &&
      !excludedTermTokens.has(token),
  );
  const originalGenericTokens = originalTokens.filter((token) =>
    GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
  );
  const embeddingTokens = normalizeSearchTokens(params.embeddingQuery);
  const anchorTokens = embeddingTokens.filter(
    (token) =>
      !SEARCH_STOPWORDS.has(token) &&
      !GENERIC_OPTIONAL_SEARCH_TERMS.has(token) &&
      !excludedTermTokens.has(token),
  );
  const genericTokens = embeddingTokens.filter((token) =>
    GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
  );
  const shouldUseHeuristicAnchorPhrases =
    requiredTerms.size === 0 &&
    requiredPhrases.size === 0 &&
    (params.intent.intentConfidence === "medium" ||
      genericTokens.length > 0 ||
      quotedPhrases.length > 0);
  const derivedHeuristicAnchorPhrases = shouldUseHeuristicAnchorPhrases
    ? heuristicAnchorPhrases
    : [];

  for (const token of genericTokens) {
    optionalTerms.add(token);
  }

  const shouldPromoteStrictIntent =
    params.intent.intentConfidence === "high" ||
    quotedPhrases.length > 0 ||
    (params.intent.intentConfidence === "medium" &&
      (anchorTokens.length > 1 ||
        derivedHeuristicAnchorPhrases.length > 0 ||
        quotedPhrases.length > 0 ||
        (anchorTokens.length === 1 && originalGenericTokens.length > 0))) ||
    (derivedHeuristicAnchorPhrases.length > 0 &&
      originalAnchorTokens.length >= 3 &&
      anchorTokens.length > 1 &&
      genericTokens.length > 0);

  if (shouldPromoteStrictIntent) {
    for (const phrase of quotedPhrases) {
      requiredPhrases.add(phrase);
    }
    for (const phrase of derivedHeuristicAnchorPhrases) {
      for (const token of normalizeSearchTokens(phrase)) {
        requiredTerms.add(token);
      }
    }

    const phraseCoveredTokens = new Set(
      [...requiredPhrases].flatMap((phrase) => normalizeSearchTokens(phrase)),
    );

    // The semantic rewrite is a sentence, not a list of mandatory
    // anchors. Use the model's topical signals when it supplied them.
    const missingAnchorTokens =
      existingAnchorGroups.length > 0 || requiredTerms.size > 0
        ? []
        : anchorTokens;
    for (const token of missingAnchorTokens) {
      if (!phraseCoveredTokens.has(token)) {
        requiredTerms.add(token);
      }
    }
    for (const phrase of explicitModifierPhrases) {
      for (const token of normalizeSearchTokens(phrase)) {
        if (
          !SEARCH_STOPWORDS.has(token) &&
          !GENERIC_OPTIONAL_SEARCH_TERMS.has(token)
        ) {
          requiredTerms.add(token);
        }
      }
    }
  }

  const phraseCoveredTokens = new Set(
    [...requiredPhrases].flatMap((phrase) => normalizeSearchTokens(phrase)),
  );
  for (const token of phraseCoveredTokens) {
    requiredTerms.delete(token);
  }

  const baseEmbeddingQuery = params.embeddingQuery.trim();
  const explicitModifierEmbeddingQuery = preserveExplicitModifierSearchPhrases({
    embeddingQuery: baseEmbeddingQuery,
    phrases: explicitModifierPhrases,
    preferredOrder: originalAnchorTokens,
  });
  const resolvedRequiredTerms =
    requiredTerms.size > 0
      ? orderSearchTerms({
          terms: [...requiredTerms],
          preferredOrders: [originalAnchorTokens, anchorTokens],
        })
      : [];
  const resolvedRequiredPhrases = [...requiredPhrases];
  const rankingPhrases = orderSearchTerms({
    terms: [
      ...new Set([
        ...modelRequiredPhrases,
        ...existingPhraseGroups.map((group) => group.phrase),
        ...resolvedRequiredTerms.filter((term) => term.includes(" ")),
        ...(existingAnchorGroups.length === 0 &&
        existingPhraseGroups.length === 0
          ? heuristicAnchorPhrases
          : []),
        ...explicitModifierPhrases,
      ]),
    ],
    preferredOrders: [
      modelRequiredPhrases,
      heuristicAnchorPhrases,
      explicitModifierPhrases,
    ],
  });
  const topicTokens = new Set([...resolvedRequiredTerms, ...anchorTokens]);
  const rankingPhraseWeights = new Map<string, number>();
  for (const phrase of heuristicAnchorPhrases) {
    const phraseTokens = normalizeSearchTokens(phrase);
    const overlapsTopic = phraseTokens.some((token) => topicTokens.has(token));

    if (!overlapsTopic) {
      rankingPhraseWeights.set(phrase, NON_OVERLAPPING_HEURISTIC_PHRASE_WEIGHT);
    }
  }
  for (const phrase of explicitModifierPhrases) {
    rankingPhraseWeights.set(phrase, 1);
  }
  const resolvedPhraseGroups = resolveFinalPhraseGroups({
    existingPhraseGroups,
    requiredPhrases: resolvedRequiredPhrases,
    rankingPhrases,
    rankingPhraseWeights,
  });
  const resolvedAnchorGroups = resolveFinalAnchorGroups({
    existingAnchorGroups,
    requiredTerms: resolvedRequiredTerms,
    optionalTerms: [...optionalTerms],
    optionalTermsToSynthesize: modelOptionalTerms,
  });
  const embeddingQuery = preserveDroppedModifierPhrasesInEmbeddingQuery({
    embeddingQuery: explicitModifierEmbeddingQuery,
    phraseGroups: resolvedPhraseGroups,
  });
  const finalAnchorGroups = resolvedAnchorGroups;

  return {
    embeddingQuery,
    ...(resolvedRequiredTerms.length > 0
      ? {
          requiredTerms: resolvedRequiredTerms,
        }
      : {}),
    ...(resolvedRequiredPhrases.length > 0
      ? { requiredPhrases: resolvedRequiredPhrases }
      : {}),
    ...(optionalTerms.size > 0 ? { optionalTerms: [...optionalTerms] } : {}),
    ...(finalAnchorGroups.length > 0
      ? { anchorGroups: finalAnchorGroups }
      : {}),
    ...(resolvedPhraseGroups.length > 0
      ? { phraseGroups: resolvedPhraseGroups }
      : {}),
    ...(excludedTerms.length > 0 ? { excludedTerms } : {}),
    ...(shouldPromoteStrictIntent
      ? { intentConfidence: "high" as const }
      : params.intent.intentConfidence
        ? { intentConfidence: params.intent.intentConfidence }
        : {}),
  };
}

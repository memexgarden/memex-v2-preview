import type {
  SearchQueryTextMatchMode,
  StructuredSearchIntent,
} from "../types";
import {
  normalizeStructuredIntentValues,
  normalizeAnchorGroups,
  orderSearchTerms,
  normalizeSearchTokens,
  GENERIC_OPTIONAL_SEARCH_TERMS,
  MAX_SEARCH_SIGNAL_GROUPS,
} from "./search-intent-normalization";
import { SEARCH_ANCHOR_WEIGHT_EPSILON } from "./search-signal-groups";
import { SEARCH_STOPWORDS } from "./index";
import { formatWebsearchOperand } from "@app/common/features/core/utils/search/search-query-text";
import { SEARCH_PRE_PAGINATION_COVERAGE_MIN_TERMS } from "@app/common/features/core/utils/search/search-lexical-coverage";

export interface StrictSearchQueryTextResult {
  queryText?: string;
  queryTextMatchMode: SearchQueryTextMatchMode;
  strictIntentApplied: boolean;
}
const STRICT_SEARCH_LEXICAL_STRONG_ANCHOR_RATIO = 0.7;

function shouldUseStrictSearchIntent(intent: StructuredSearchIntent): boolean {
  if (intent.intentConfidence !== "high") {
    return false;
  }

  const requiredTerms = normalizeStructuredIntentValues(intent.requiredTerms);
  const requiredPhrases = normalizeStructuredIntentValues(
    intent.requiredPhrases,
  );

  return requiredTerms.length > 0 || requiredPhrases.length > 0;
}

export function buildStrictSearchQueryText(
  intent: StructuredSearchIntent,
): StrictSearchQueryTextResult {
  if (!shouldUseStrictSearchIntent(intent)) {
    return {
      queryTextMatchMode: "OR",
      strictIntentApplied: false,
    };
  }

  const requiredTerms = normalizeStructuredIntentValues(intent.requiredTerms);
  const requiredPhrases = normalizeStructuredIntentValues(
    intent.requiredPhrases,
  );
  const anchorGroups = normalizeAnchorGroups(intent.anchorGroups);
  const excludedTerms = normalizeStructuredIntentValues(intent.excludedTerms);
  const strongestAnchorWeight =
    anchorGroups.length > 0
      ? Math.max(...anchorGroups.map((anchorGroup) => anchorGroup.weight))
      : null;
  const lexicalRequiredTerms =
    strongestAnchorWeight != null
      ? orderSearchTerms({
          terms: [
            ...new Set(
              anchorGroups
                .filter(
                  (anchorGroup) =>
                    anchorGroup.weight >=
                    strongestAnchorWeight *
                      STRICT_SEARCH_LEXICAL_STRONG_ANCHOR_RATIO -
                      SEARCH_ANCHOR_WEIGHT_EPSILON,
                )
                .flatMap((anchorGroup) =>
                  anchorGroup.exactTerms.filter((term) =>
                    requiredTerms.includes(term),
                  ),
                ),
            ),
          ],
          preferredOrders: [requiredTerms],
        })
      : [];
  const requiredParts = [
    ...(lexicalRequiredTerms.length > 0 ? lexicalRequiredTerms : requiredTerms),
    ...requiredPhrases.map((phrase) => `"${phrase}"`),
  ];

  if (requiredParts.length === 0) {
    return {
      queryTextMatchMode: "OR",
      strictIntentApplied: false,
    };
  }

  if (requiredPhrases.length > 0 || excludedTerms.length > 0) {
    const queryText = [
      ...(lexicalRequiredTerms.length > 0
        ? lexicalRequiredTerms
        : requiredTerms
      ).map(formatWebsearchOperand),
      ...requiredPhrases.map((phrase) => `"${phrase}"`),
      ...excludedTerms.map(
        (excludedTerm) => `-${formatWebsearchOperand(excludedTerm)}`,
      ),
    ]
      .join(" ")
      .trim();

    return {
      queryText: queryText.length > 0 ? queryText : undefined,
      queryTextMatchMode: "WEBSEARCH",
      strictIntentApplied: queryText.length > 0,
    };
  }

  const queryText = (
    lexicalRequiredTerms.length > 0 ? lexicalRequiredTerms : requiredTerms
  )
    .join(" ")
    .trim();

  return {
    queryText: queryText.length > 0 ? queryText : undefined,
    queryTextMatchMode: "OR",
    strictIntentApplied: queryText.length > 0,
  };
}

export function buildLexicalCandidateConceptGroups(
  intent: StructuredSearchIntent,
): string[][] | undefined {
  if (!shouldUseStrictSearchIntent(intent)) {
    return undefined;
  }

  const hasTopicalToken = (term: string): boolean =>
    normalizeSearchTokens(term).some(
      (token) =>
        !SEARCH_STOPWORDS.has(token) &&
        !GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
    );
  const requiredTerms = normalizeStructuredIntentValues(
    intent.requiredTerms,
  ).filter(hasTopicalToken);
  const requiredTermSet = new Set(requiredTerms);
  const anchorGroups = normalizeAnchorGroups(intent.anchorGroups);
  const strongestAnchorWeight = Math.max(
    0,
    ...anchorGroups.map((group) => group.weight),
  );
  const strongConcepts = anchorGroups
    .filter(
      (group) =>
        group.weight >=
          strongestAnchorWeight * STRICT_SEARCH_LEXICAL_STRONG_ANCHOR_RATIO -
            SEARCH_ANCHOR_WEIGHT_EPSILON &&
        group.exactTerms.some((term) => requiredTermSet.has(term)),
    )
    .sort((left, right) => right.weight - left.weight)
    .map((group) => group.exactTerms.filter(hasTopicalToken));
  const concepts =
    strongConcepts.length > 0
      ? strongConcepts
      : requiredTerms.map((term) => [term]);
  const seenConcepts = new Set<string>();
  const uniqueConcepts = concepts.filter((terms) => {
    const key = JSON.stringify([...terms].sort());
    if (terms.length === 0 || seenConcepts.has(key)) {
      return false;
    }
    seenConcepts.add(key);
    return true;
  });

  // Restrict broad multi-concept expansion only. Short, specific queries
  // often have one literal match and paraphrased or abbreviated modifiers.
  // Keep alternatives grouped without changing the terms used for ranking.
  return uniqueConcepts.length >= SEARCH_PRE_PAGINATION_COVERAGE_MIN_TERMS
    ? uniqueConcepts.slice(0, MAX_SEARCH_SIGNAL_GROUPS)
    : undefined;
}

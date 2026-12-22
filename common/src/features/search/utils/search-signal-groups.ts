import type { SearchAnchorGroup, SearchPhraseGroup } from "../types";
import {
  MAX_SECONDARY_SEARCH_ANCHOR_WEIGHT,
  normalizeSearchTokens,
  GENERIC_OPTIONAL_SEARCH_TERMS,
  normalizeStructuredIntentValues,
  orderSearchTerms,
  DEFAULT_SEARCH_ANCHOR_WEIGHT,
  MAX_SEARCH_SIGNAL_GROUPS,
} from "./search-intent-normalization";
import { preprocessSearchQuery } from "@app/common/features/core/utils/search/search-query-text";

const SECONDARY_SEARCH_ANCHOR_WEIGHT = 0.35;
const GENERIC_OPTIONAL_SEARCH_ANCHOR_WEIGHT = 0.1;
export const NON_OVERLAPPING_HEURISTIC_PHRASE_WEIGHT = 0.1;
export const MIN_MODIFIER_SEARCH_PHRASE_WEIGHT = 0.7;
export const SEARCH_ANCHOR_WEIGHT_EPSILON = 0.000001;

function clampSecondarySearchAnchorWeight(weight: number): number {
  return Math.min(
    Math.max(weight, SECONDARY_SEARCH_ANCHOR_WEIGHT),
    MAX_SECONDARY_SEARCH_ANCHOR_WEIGHT,
  );
}

function isGenericOptionalSearchSignal(term: string): boolean {
  const tokens = normalizeSearchTokens(term);
  return (
    tokens.length > 0 &&
    tokens.every((token) => GENERIC_OPTIONAL_SEARCH_TERMS.has(token))
  );
}

export function resolveFinalAnchorGroups(params: {
  existingAnchorGroups: SearchAnchorGroup[];
  requiredTerms: string[];
  optionalTerms?: string[];
  optionalTermsToSynthesize?: string[];
}): SearchAnchorGroup[] {
  if (
    params.requiredTerms.length === 0 &&
    params.existingAnchorGroups.length === 0
  ) {
    return [];
  }

  const requiredTermSet = new Set(params.requiredTerms);
  const optionalTerms = normalizeStructuredIntentValues(params.optionalTerms);
  const optionalTermSet = new Set(optionalTerms);
  const optionalTermsToSynthesize = normalizeStructuredIntentValues(
    params.optionalTermsToSynthesize ?? params.optionalTerms,
  );
  const coveredTerms = new Set<string>();
  const resolvedGroups: SearchAnchorGroup[] = [];
  const seenKeys = new Set<string>();

  for (const anchorGroup of params.existingAnchorGroups) {
    const matchesRequiredTerms = anchorGroup.exactTerms.some((term) =>
      requiredTermSet.has(term),
    );
    const matchesDemotedGenericTerm = anchorGroup.exactTerms.some(
      (term) =>
        optionalTermSet.has(term) && isGenericOptionalSearchSignal(term),
    );
    const exactTerms = orderSearchTerms({
      terms: anchorGroup.exactTerms,
      preferredOrders: [params.requiredTerms, optionalTerms],
    });

    if (exactTerms.length === 0 || seenKeys.has(anchorGroup.key)) {
      continue;
    }

    resolvedGroups.push({
      key: anchorGroup.key,
      exactTerms,
      weight: matchesRequiredTerms
        ? anchorGroup.weight
        : matchesDemotedGenericTerm
          ? SECONDARY_SEARCH_ANCHOR_WEIGHT
          : clampSecondarySearchAnchorWeight(anchorGroup.weight),
    });
    seenKeys.add(anchorGroup.key);

    for (const exactTerm of exactTerms) {
      coveredTerms.add(exactTerm);
    }
  }

  for (const requiredTerm of params.requiredTerms) {
    if (coveredTerms.has(requiredTerm) || seenKeys.has(requiredTerm)) {
      continue;
    }

    resolvedGroups.push({
      key: requiredTerm,
      exactTerms: [requiredTerm],
      weight: DEFAULT_SEARCH_ANCHOR_WEIGHT,
    });
    seenKeys.add(requiredTerm);
    coveredTerms.add(requiredTerm);
  }

  for (const optionalTerm of optionalTermsToSynthesize) {
    if (coveredTerms.has(optionalTerm) || seenKeys.has(optionalTerm)) {
      continue;
    }

    resolvedGroups.push({
      key: optionalTerm,
      exactTerms: [optionalTerm],
      weight: isGenericOptionalSearchSignal(optionalTerm)
        ? GENERIC_OPTIONAL_SEARCH_ANCHOR_WEIGHT
        : SECONDARY_SEARCH_ANCHOR_WEIGHT,
    });
    seenKeys.add(optionalTerm);
    coveredTerms.add(optionalTerm);
  }

  const termOrder = new Map(
    params.requiredTerms.map((term, index) => [term, index] as const),
  );
  const optionalOrder = new Map(
    optionalTerms.map((term, index) => [term, index] as const),
  );

  const exactTermOwnerByNormalizedTerm = new Map<
    string,
    { groupIndex: number; key: string; weight: number }
  >();
  for (const [groupIndex, anchorGroup] of resolvedGroups.entries()) {
    for (const exactTerm of anchorGroup.exactTerms) {
      const normalizedExactTerm = preprocessSearchQuery(exactTerm)
        .toLowerCase()
        .trim();
      const currentOwner =
        exactTermOwnerByNormalizedTerm.get(normalizedExactTerm);
      const candidateOwner = {
        groupIndex,
        key: anchorGroup.key,
        weight: anchorGroup.weight,
      };
      const shouldReplaceOwner =
        currentOwner == null ||
        candidateOwner.weight >
          currentOwner.weight + SEARCH_ANCHOR_WEIGHT_EPSILON ||
        (Math.abs(candidateOwner.weight - currentOwner.weight) <=
          SEARCH_ANCHOR_WEIGHT_EPSILON &&
          (candidateOwner.groupIndex < currentOwner.groupIndex ||
            (candidateOwner.groupIndex === currentOwner.groupIndex &&
              candidateOwner.key.localeCompare(currentOwner.key) < 0)));

      if (shouldReplaceOwner) {
        exactTermOwnerByNormalizedTerm.set(normalizedExactTerm, candidateOwner);
      }
    }
  }

  const deduplicatedGroups = resolvedGroups.flatMap(
    (anchorGroup, groupIndex) => {
      const exactTerms = anchorGroup.exactTerms.filter((exactTerm) => {
        const normalizedExactTerm = preprocessSearchQuery(exactTerm)
          .toLowerCase()
          .trim();
        return (
          exactTermOwnerByNormalizedTerm.get(normalizedExactTerm)
            ?.groupIndex === groupIndex
        );
      });

      return exactTerms.length > 0
        ? [
            {
              ...anchorGroup,
              exactTerms,
            },
          ]
        : [];
    },
  );

  return deduplicatedGroups
    .sort((a, b) => {
      const aIndex = Math.min(
        ...a.exactTerms.map(
          (term) => termOrder.get(term) ?? Number.MAX_SAFE_INTEGER,
        ),
      );
      const bIndex = Math.min(
        ...b.exactTerms.map(
          (term) => termOrder.get(term) ?? Number.MAX_SAFE_INTEGER,
        ),
      );

      if (aIndex !== bIndex) {
        return aIndex - bIndex;
      }

      const weightDelta = b.weight - a.weight;
      if (Math.abs(weightDelta) > SEARCH_ANCHOR_WEIGHT_EPSILON) {
        return weightDelta;
      }

      const aOptionalIndex = Math.min(
        ...a.exactTerms.map(
          (term) => optionalOrder.get(term) ?? Number.MAX_SAFE_INTEGER,
        ),
      );
      const bOptionalIndex = Math.min(
        ...b.exactTerms.map(
          (term) => optionalOrder.get(term) ?? Number.MAX_SAFE_INTEGER,
        ),
      );

      if (aOptionalIndex !== bOptionalIndex) {
        return aOptionalIndex - bOptionalIndex;
      }

      return a.key.localeCompare(b.key);
    })
    .slice(0, MAX_SEARCH_SIGNAL_GROUPS);
}

export function resolveFinalPhraseGroups(params: {
  existingPhraseGroups: SearchPhraseGroup[];
  requiredPhrases: string[];
  rankingPhrases?: string[];
  rankingPhraseWeights?: Map<string, number>;
}): SearchPhraseGroup[] {
  const requestedPhrases = orderSearchTerms({
    terms: [
      ...new Set([
        ...params.requiredPhrases,
        ...(params.rankingPhrases ?? []),
        ...params.existingPhraseGroups.map((phraseGroup) => phraseGroup.phrase),
      ]),
    ],
    preferredOrders: [
      params.requiredPhrases,
      params.rankingPhrases ?? [],
      params.existingPhraseGroups.map((phraseGroup) => phraseGroup.phrase),
    ],
  });

  if (requestedPhrases.length === 0) {
    return [];
  }

  const phraseSet = new Set(requestedPhrases);
  const resolvedGroups = params.existingPhraseGroups
    .filter((phraseGroup) => phraseSet.has(phraseGroup.phrase))
    .map((phraseGroup) => ({
      ...phraseGroup,
      weight:
        params.requiredPhrases.includes(phraseGroup.phrase) ||
        (params.rankingPhrases ?? []).includes(phraseGroup.phrase)
          ? phraseGroup.weight
          : clampSecondarySearchAnchorWeight(phraseGroup.weight),
    }));
  const coveredPhrases = new Set(
    resolvedGroups.map((phraseGroup) => phraseGroup.phrase),
  );

  for (const requestedPhrase of requestedPhrases) {
    if (coveredPhrases.has(requestedPhrase)) {
      continue;
    }

    resolvedGroups.push({
      phrase: requestedPhrase,
      weight:
        params.rankingPhraseWeights?.get(requestedPhrase) ??
        DEFAULT_SEARCH_ANCHOR_WEIGHT,
    });
  }

  const phraseOrder = new Map(
    requestedPhrases.map((phrase, index) => [phrase, index] as const),
  );

  return resolvedGroups
    .sort(
      (a, b) =>
        (phraseOrder.get(a.phrase) ?? Number.MAX_SAFE_INTEGER) -
        (phraseOrder.get(b.phrase) ?? Number.MAX_SAFE_INTEGER),
    )
    .slice(0, MAX_SEARCH_SIGNAL_GROUPS);
}

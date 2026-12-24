import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SearchRetrievalDebug,
  SearchRetrievalDebugResultScore,
} from "@app/common/features/cloud-functions/services/types";
import {
  buildSearchMatchPlan,
  evaluateSearchMatch,
  SHORT_QUERY_MAX_CONCEPTS,
} from "./search-match-plan";
import { getContentEntityValue } from "./search-result-entities";
import type { SearchSessionSnapshotPayloadV2 } from "./types";

const RANK_SCORE_K = 60;
const DIAGNOSTIC_RANK_LIMIT = 30;

export type MatchEvidenceRanking = {
  results: ContentEntity[];
  /** The results that match the query itself, and not only its topic. */
  goodMatchResultIds?: Set<string>;
  diagnostic: NonNullable<SearchRetrievalDebug["lexicalTermCoverageBoost"]>;
};

/**
 * Puts the results with the exact phrase or all the words of the query before
 * the results that share only its topic. Undefined when retrieval did not
 * report what the results contain.
 */
export function rankByMatchEvidence(params: {
  query: string | undefined;
  results: ContentEntity[];
  resultScores?: SearchRetrievalDebugResultScore[];
  /**
   * The database already put the results in order of their evidence for a
   * rewritten question, whose words the user did not type.
   */
  isOrderedByEvidence: boolean;
}): MatchEvidenceRanking | undefined {
  const { isOrderedByEvidence } = params;
  const plan = buildSearchMatchPlan(params.query);
  if (!plan) return undefined;
  const isShort = plan.concepts.length <= SHORT_QUERY_MAX_CONCEPTS;
  const rankingByResultId = new Map(
    params.resultScores?.map(({ resultId, ranking }) => [resultId, ranking]),
  );
  const scored: Array<{
    entity: ContentEntity;
    index: number;
    coveredTerms: string[];
    coverage: number;
    isGoodMatch: boolean;
    hasWholePhrase: boolean;
    adjustedRankScore: number;
  }> = [];
  for (const [index, entity] of params.results.entries()) {
    const covered = getContentEntityValue(entity, "rankingCoveredTerms");
    if (!Array.isArray(covered)) return undefined;
    const coveredTerms = covered.filter(
      (term): term is string => typeof term === "string",
    );
    const ranking = rankingByResultId.get(entity.id);
    const evidence = evaluateSearchMatch(plan, new Set(coveredTerms));
    const isNamedMatch =
      plan.concepts.length === 1 &&
      ((ranking?.socialIdentityMatchCount ?? 0) > 0 ||
        (ranking?.namedEntityEvidence?.length ?? 0) > 0);
    scored.push({
      entity,
      index,
      coveredTerms,
      ...evidence,
      // A person or named entity that the whole query names.
      isGoodMatch: evidence.isGoodMatch || isNamedMatch,
      adjustedRankScore:
        (isOrderedByEvidence
          ? 1 + (isShort ? 0 : evidence.coverage ** 2)
          : 1 + evidence.coverage ** 2 + evidence.phraseShare) /
        (RANK_SCORE_K + index + 1),
    });
  }
  const sorted = [...scored].sort(
    (left, right) =>
      (isOrderedByEvidence
        ? 0
        : Number(right.isGoodMatch) - Number(left.isGoodMatch) ||
          Number(right.hasWholePhrase) - Number(left.hasWholePhrase)) ||
      right.adjustedRankScore - left.adjustedRankScore ||
      left.index - right.index,
  );
  const ranks = sorted.map((result, rank) => ({ ...result, rank }));
  return {
    results: ranks.map(({ entity }) => entity),
    ...(isOrderedByEvidence
      ? {}
      : {
          goodMatchResultIds: new Set(
            ranks
              .filter(({ isGoodMatch }) => isGoodMatch)
              .map(({ entity }) => entity.id),
          ),
        }),
    diagnostic: {
      source: "post_retrieval",
      queryTerms: plan.concepts.map(({ key }) => key),
      applied: true,
      results: ranks
        .filter(
          ({ index, rank }) =>
            index < DIAGNOSTIC_RANK_LIMIT || rank < DIAGNOSTIC_RANK_LIMIT,
        )
        .map(
          ({
            entity,
            index,
            rank,
            coveredTerms,
            coverage,
            adjustedRankScore,
          }) => ({
            resultId: entity.id,
            beforeRank: index + 1,
            afterRank: rank + 1,
            coveredTerms,
            coverage,
            adjustedRankScore,
          }),
        ),
    },
  };
}

/** The good matches among the results of one page. */
export function keepGoodMatches(
  goodMatchResultIds: Iterable<string> | undefined,
  pageResultIds: string[],
): string[] | undefined {
  if (!goodMatchResultIds) return undefined;
  const good = new Set(goodMatchResultIds);
  return pageResultIds.filter((id) => good.has(id));
}

/** Whether every result of the reranked blocks so far is a good match. */
export const hasOnlyGoodMatches = (
  payload: SearchSessionSnapshotPayloadV2 | undefined,
): boolean =>
  payload != null &&
  [payload, ...Object.values(payload.followingBlocks ?? {})].every(
    ({ goodMatchResultIds, baseResultIds }) =>
      goodMatchResultIds?.length === baseResultIds.length,
  );

export function putGoodMatchesFirst<T extends { id: string }>(
  results: T[],
  goodMatchResultIds: ReadonlySet<string> | undefined,
): T[] {
  if (!goodMatchResultIds) return results;
  return [
    ...results.filter(({ id }) => goodMatchResultIds.has(id)),
    ...results.filter(({ id }) => !goodMatchResultIds.has(id)),
  ];
}

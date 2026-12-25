import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SearchRetrievalDebug,
  SearchRetrievalDebugResultScore,
} from "@app/common/features/cloud-functions/services/types";
import {
  buildSearchMatchPlan,
  evaluateSearchMatch,
  SHORT_QUERY_MAX_CONCEPTS,
  type SearchMatchPlan,
} from "./search-match-plan";
import { getContentEntityValue } from "./search-result-entities";
import type { SearchSessionSnapshotPayloadV2 } from "./types";

const RANK_SCORE_K = 60;
const DIAGNOSTIC_RANK_LIMIT = 30;
const MAX_LOOSE_RESULTS_AFTER_GOOD_MATCHES = 10;

export type MatchEvidenceRanking = {
  results: ContentEntity[];
  /** The results that match the query itself, and not only its topic. */
  goodMatchResultIds?: Set<string>;
  diagnostic: NonNullable<SearchRetrievalDebug["lexicalTermCoverageBoost"]>;
};

/** A word that few results have says more about them than a common one. */
function weighByRarity(
  { concepts }: SearchMatchPlan,
  coveredTermsByResult: string[][],
): Map<string, number> {
  const resultCounts = new Map<string, number>();
  for (const term of coveredTermsByResult.flat())
    resultCounts.set(term, (resultCounts.get(term) ?? 0) + 1);
  return new Map(
    concepts.map(({ key }) => [
      key,
      Math.log(
        1 +
          coveredTermsByResult.length / Math.max(1, resultCounts.get(key) ?? 0),
      ),
    ]),
  );
}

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
  const coveredTermsByResult: string[][] = [];
  for (const entity of params.results) {
    const covered = getContentEntityValue(entity, "rankingCoveredTerms");
    if (!Array.isArray(covered)) return undefined;
    coveredTermsByResult.push(
      covered.filter((term): term is string => typeof term === "string"),
    );
  }
  const weights = weighByRarity(plan, coveredTermsByResult);
  for (const [index, entity] of params.results.entries()) {
    const coveredTerms = coveredTermsByResult[index];
    const ranking = rankingByResultId.get(entity.id);
    const evidence = evaluateSearchMatch(plan, new Set(coveredTerms), weights);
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

export interface MatchCounts {
  good: number;
  loose: number;
}

/** What the earlier blocks show, unless a block was grouped without the judge. */
export function countJudgedMatches(
  payload: SearchSessionSnapshotPayloadV2 | undefined,
): MatchCounts | undefined {
  if (!payload) return undefined;
  const counts = { good: 0, loose: 0 };
  for (const block of [
    payload,
    ...Object.values(payload.followingBlocks ?? {}),
  ]) {
    if (!block.rerankedBlock?.isJudged || !block.goodMatchResultIds)
      return undefined;
    counts.good += block.goodMatchResultIds.length;
    counts.loose +=
      block.baseResultIds.length - block.goodMatchResultIds.length;
  }
  return counts;
}

/**
 * Ends a list with good matches after a few loosely related results, counted
 * over all its blocks. Expects the good matches first.
 */
export function limitLooseResults<T extends { id: string }>(params: {
  results: T[];
  goodMatchResultIds: ReadonlySet<string>;
  earlier: MatchCounts;
}): { results: T[]; endsList: boolean } {
  const { results, goodMatchResultIds, earlier } = params;
  const good = results.filter(({ id }) => goodMatchResultIds.has(id)).length;
  const remaining = MAX_LOOSE_RESULTS_AFTER_GOOD_MATCHES - earlier.loose;
  if (earlier.good + good === 0 || results.length - good < remaining)
    return { results, endsList: false };
  return { results: results.slice(0, good + remaining), endsList: true };
}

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

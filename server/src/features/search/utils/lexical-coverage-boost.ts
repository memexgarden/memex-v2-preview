import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  getLexicalCoverageTerms,
  normalizeTitleLightText,
  normalizeLexicalCoverageToken,
} from "@app/common/features/core/utils/search/search-lexical-coverage";
import { type SearchQueryTextMatchMode } from "@app/common/features/search/types";
import type {
  SearchChunkMatchContextsByResultId,
  SearchRetrievalDebugResultScore,
  SearchRetrievalDebug,
} from "@app/common/features/cloud-functions/services/types";
import { normalizeWebContentEntities } from "@app/common/features/core/utils/content/normalize-web-content-entity";
import { readEffect } from "../../core/utils/read-effect";
import { extractContentText } from "../extractors/registry";
import type { SearchRewriteClassification } from "./search-rewrite-decision";
import { getStringEntityValue } from "./search-result-entities";

const LEXICAL_COVERAGE_RRF_K = 60;

const LEXICAL_COVERAGE_WEIGHT = 1;

const LEXICAL_COVERAGE_MIN_QUERY_TERMS = 5;

const LEXICAL_COVERAGE_DIAGNOSTIC_RANK_LIMIT = 30;

const LEXICAL_COVERAGE_PRESERVE_MAX_SEARCHABLE_UNITS = 32;

function getTitleLightText(entity: ContentEntity): string {
  const title = getStringEntityValue(entity, [
    "title",
    "name",
    "pageTitle",
    "source_title",
    "sourceTitle",
    "threadTitle",
    "channel_title",
    "display_name",
  ]);

  if (title) {
    return title;
  }

  return entity.type === "twitter"
    ? (getStringEntityValue(entity, ["text"]) ?? "")
    : "";
}

function getLexicalCoverageEntityTerms(text: string): Set<string> {
  return new Set(
    (normalizeTitleLightText(text).match(/[a-z0-9]+/g) ?? []).map(
      normalizeLexicalCoverageToken,
    ),
  );
}

function getCoveredLexicalTerms(
  queryTerms: string[],
  entityTerms: Set<string>,
): string[] {
  const entityTermList = [...entityTerms];
  return queryTerms.filter(
    (term) =>
      entityTerms.has(term) ||
      (term.length >= 4 &&
        entityTermList.some((entityTerm) => entityTerm.endsWith(term))),
  );
}

export function buildRankingCoverageEvidenceByResultId(
  exactChunkMatchesByResultId: SearchChunkMatchContextsByResultId,
): Record<string, string[]> {
  const evidenceByResultId: Record<string, string[]> = {};

  for (const [resultId, matchContexts] of Object.entries(
    exactChunkMatchesByResultId,
  )) {
    const evidence = (matchContexts ?? [])
      .flatMap((matchContext) => matchContext.chunks)
      .map((chunk) => chunk.text.trim())
      .filter((text) => text.length > 0);

    evidenceByResultId[resultId] = evidence;
  }

  return evidenceByResultId;
}

export const applyLexicalTermCoverageBoostWithDiagnostic = Effect.fnUntraced(
  function* (params: {
    query: string | undefined;
    results: ContentEntity[];
    coverageEvidenceByResultId?: Record<string, string[]>;
    resultScores?: SearchRetrievalDebugResultScore[];
  }): Effect.fn.Return<
    {
      results: ContentEntity[];
      diagnostic: NonNullable<SearchRetrievalDebug["lexicalTermCoverageBoost"]>;
    },
    unknown
  > {
    const queryTerms = getLexicalCoverageTerms(params.query);
    if (
      params.results.length <= 1 ||
      queryTerms.length < LEXICAL_COVERAGE_MIN_QUERY_TERMS
    ) {
      return {
        results: params.results,
        diagnostic: {
          queryTerms,
          applied: false,
          results: [],
        },
      };
    }

    const scoredResults = yield* Effect.forEach(
      params.results,
      Effect.fnUntraced(function* (entity, index) {
        const coverageEvidence = params.coverageEvidenceByResultId?.[entity.id];
        const titleTerms = getLexicalCoverageEntityTerms(
          getTitleLightText(entity),
        );
        const normalizedEntity =
          normalizeWebContentEntities([entity])[0] ?? entity;
        const searchableText = yield* readEffect(() =>
          extractContentText(
            normalizedEntity.type,
            normalizedEntity as unknown as Record<string, unknown>,
            "embed",
          ),
        );
        const documentTerms = new Set([
          ...getLexicalCoverageEntityTerms(searchableText),
          ...titleTerms,
        ]);
        const coveredTerms = getCoveredLexicalTerms(queryTerms, documentTerms);
        const documentCoverage = coveredTerms.length / queryTerms.length;
        let coverage = documentCoverage;
        let matchedEvidenceCoverage: number | undefined;
        if (coverageEvidence !== undefined) {
          const matchedEvidenceTerms = new Set([
            ...coverageEvidence.flatMap((evidence) => [
              ...getLexicalCoverageEntityTerms(evidence),
            ]),
            ...titleTerms,
          ]);
          matchedEvidenceCoverage =
            getCoveredLexicalTerms(queryTerms, matchedEvidenceTerms).length /
            queryTerms.length;
          coverage = (documentCoverage + matchedEvidenceCoverage) / 2;
        }
        const originalRankScore = 1 / (LEXICAL_COVERAGE_RRF_K + index + 1);

        return {
          entity,
          index,
          coveredTerms,
          coverage,
          documentCoverage,
          matchedEvidenceCoverage,
          adjustedRankScore:
            originalRankScore * (1 + LEXICAL_COVERAGE_WEIGHT * coverage ** 2),
        };
      }),
      { concurrency: "unbounded" },
    );

    const sortedResults = scoredResults.sort(
      (left, right) =>
        right.adjustedRankScore - left.adjustedRankScore ||
        left.index - right.index,
    );
    const originalTopResult = params.results[0];
    const originalTopScore = params.resultScores?.find(
      (score) => score.resultId === originalTopResult.id,
    );
    const preserveOriginalTopResult =
      (originalTopScore?.ftsScore ?? 0) > 0 &&
      (originalTopScore?.vectorScore ?? 0) > 0 &&
      (originalTopScore?.ranking?.exactPhraseWeight ?? 0) > 0 &&
      (originalTopScore?.ranking?.searchableUnitCount ?? Infinity) <=
        LEXICAL_COVERAGE_PRESERVE_MAX_SEARCHABLE_UNITS;
    if (preserveOriginalTopResult) {
      const sortedTopIndex = sortedResults.findIndex(
        ({ entity }) => entity.id === originalTopResult.id,
      );
      if (sortedTopIndex > 0) {
        const [topResult] = sortedResults.splice(sortedTopIndex, 1);
        sortedResults.unshift(topResult);
      }
    }
    const afterRankByResultId = new Map(
      sortedResults.map(({ entity }, index) => [entity.id, index + 1]),
    );

    return {
      results: sortedResults.map(({ entity }) => entity),
      diagnostic: {
        source: "post_retrieval",
        queryTerms,
        applied: true,
        ...(preserveOriginalTopResult
          ? { preservedTopResultId: originalTopResult.id }
          : {}),
        results: scoredResults
          .filter(({ entity, index }) => {
            const afterRank = afterRankByResultId.get(entity.id) ?? index + 1;
            return (
              index < LEXICAL_COVERAGE_DIAGNOSTIC_RANK_LIMIT ||
              afterRank <= LEXICAL_COVERAGE_DIAGNOSTIC_RANK_LIMIT
            );
          })
          .map(
            ({
              entity,
              index,
              coveredTerms,
              coverage,
              documentCoverage,
              matchedEvidenceCoverage,
              adjustedRankScore,
            }) => ({
              resultId: entity.id,
              beforeRank: index + 1,
              afterRank: afterRankByResultId.get(entity.id) ?? index + 1,
              coveredTerms,
              coverage,
              documentCoverage,
              ...(matchedEvidenceCoverage !== undefined
                ? { matchedEvidenceCoverage }
                : {}),
              adjustedRankScore,
            }),
          ),
      },
    };
  },
);

export function shouldApplyLexicalTermCoverageBoost(params: {
  matchMode: SearchQueryTextMatchMode;
  sortBy: string | undefined;
  rewriteClassification: SearchRewriteClassification | undefined;
}): boolean {
  return params.matchMode === "OR" && params.sortBy == null;
}

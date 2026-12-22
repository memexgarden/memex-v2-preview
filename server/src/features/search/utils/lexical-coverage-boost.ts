import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  getLexicalCoverageTerms,
  normalizeTitleLightText,
  normalizeLexicalCoverageToken,
  type SearchQueryTextMatchMode,
} from "@app/common/features/search/utils";
import type {
  SearchChunkMatchContextsByResultId,
  SearchRetrievalDebugResultScore,
  SearchRetrievalDebug,
} from "@app/common/features/cloud-functions/services/types";
import { normalizeWebContentEntities } from "@app/common/features/page-interactions/utils/normalize-web-content-entity";
import { extractContentText } from "../extractors/registry";
import type { SearchRewriteClassification } from "./search-rewrite-decision";
import {
  getStringEntityValue,
  getContentEntityValue,
} from "./search-result-entities";

const LEXICAL_COVERAGE_RRF_K = 60;

const LEXICAL_COVERAGE_WEIGHT = 1;

const LEXICAL_COVERAGE_MIN_QUERY_TERMS = 5;

const LEXICAL_COVERAGE_DIAGNOSTIC_RANK_LIMIT = 30;

const LEXICAL_COVERAGE_PRESERVE_MAX_SEARCHABLE_UNITS = 32;

// Retrieval reports which of these words each ranked result's chunks contain,
// only for queries long enough for the coverage boost.
export const getRankingCoverageTerms = (
  queryText: string | undefined,
): string[] => {
  const terms = getLexicalCoverageTerms(queryText);
  return terms.length >= LEXICAL_COVERAGE_MIN_QUERY_TERMS ? terms : [];
};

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

export async function applyLexicalTermCoverageBoostWithDiagnostic(params: {
  query: string | undefined;
  results: ContentEntity[];
  coverageEvidenceByResultId?: Record<string, string[]>;
  resultScores?: SearchRetrievalDebugResultScore[];
}): Promise<{
  results: ContentEntity[];
  diagnostic: NonNullable<SearchRetrievalDebug["lexicalTermCoverageBoost"]>;
}> {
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

  const scoredResults = await Promise.all(
    params.results.map(async (entity, index) => {
      const rankingCoveredTerms = getContentEntityValue(
        entity,
        "rankingCoveredTerms",
      );
      const coverageEvidence = params.coverageEvidenceByResultId?.[entity.id];
      const titleTerms = getLexicalCoverageEntityTerms(
        getTitleLightText(entity),
      );
      let coveredTerms: string[];
      let coverage: number;
      let documentCoverage: number | undefined;
      let matchedEvidenceCoverage: number | undefined;

      // A ranking-only result carries the query words that any of its
      // keyword-matched chunks contains, per Qdrant's search per word.
      if (Array.isArray(rankingCoveredTerms)) {
        const entityTerms = new Set([
          ...rankingCoveredTerms.filter(
            (term): term is string => typeof term === "string",
          ),
          ...titleTerms,
        ]);
        coveredTerms = getCoveredLexicalTerms(queryTerms, entityTerms);
        coverage = coveredTerms.length / queryTerms.length;
      } else {
        const normalizedEntity =
          normalizeWebContentEntities([entity])[0] ?? entity;
        const searchableText = await extractContentText(
          normalizedEntity.type,
          normalizedEntity as unknown as Record<string, unknown>,
          "embed",
        );
        const documentTerms = new Set([
          ...getLexicalCoverageEntityTerms(searchableText),
          ...titleTerms,
        ]);
        coveredTerms = getCoveredLexicalTerms(queryTerms, documentTerms);
        documentCoverage = coveredTerms.length / queryTerms.length;

        if (coverageEvidence !== undefined) {
          const matchedEvidenceTerms = new Set([
            ...coverageEvidence.flatMap((evidence) => [
              ...getLexicalCoverageEntityTerms(evidence),
            ]),
            ...titleTerms,
          ]);
          const matchedEvidenceCoveredTerms = getCoveredLexicalTerms(
            queryTerms,
            matchedEvidenceTerms,
          );
          matchedEvidenceCoverage =
            matchedEvidenceCoveredTerms.length / queryTerms.length;
          coverage = (documentCoverage + matchedEvidenceCoverage) / 2;
        } else {
          coverage = documentCoverage;
        }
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
            ...(documentCoverage !== undefined ? { documentCoverage } : {}),
            ...(matchedEvidenceCoverage !== undefined
              ? { matchedEvidenceCoverage }
              : {}),
            adjustedRankScore,
          }),
        ),
    },
  };
}

export async function applyLexicalTermCoverageBoost(params: {
  query: string | undefined;
  results: ContentEntity[];
  coverageEvidenceByResultId?: Record<string, string[]>;
  resultScores?: SearchRetrievalDebugResultScore[];
}): Promise<ContentEntity[]> {
  return (await applyLexicalTermCoverageBoostWithDiagnostic(params)).results;
}

export function shouldApplyLexicalTermCoverageBoost(params: {
  matchMode: SearchQueryTextMatchMode;
  sortBy: string | undefined;
  rewriteClassification: SearchRewriteClassification | undefined;
}): boolean {
  return params.matchMode === "OR" && params.sortBy == null;
}

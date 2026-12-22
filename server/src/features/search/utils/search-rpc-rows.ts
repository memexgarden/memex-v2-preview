import { parseNamedEntitySearchEvidence } from "@app/common/features/named-entities/search-evidence";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { HybridSearchRow } from "@app/common/features/page-interactions/utils/hybrid-search-row-mapping";
import type {
  SearchRetrievalDebugResultScore,
  SearchRankingDebug,
} from "@app/common/features/cloud-functions/services/types";
import type {
  SearchExecutionResult,
  SearchChunkMatch,
  RankingMatchedChunk,
} from "./search-execution-types";

export const collectRpcResultScores = (
  rows: HybridSearchRow[],
): SearchRetrievalDebugResultScore[] => {
  const seenResultIds = new Set<string>();
  const resultScores: SearchRetrievalDebugResultScore[] = [];

  for (const row of rows) {
    const payload =
      row.payload && typeof row.payload === "object"
        ? (row.payload as Record<string, unknown>)
        : null;
    const resultId = typeof payload?.id === "string" ? payload.id : undefined;
    if (!resultId || seenResultIds.has(resultId)) {
      continue;
    }

    seenResultIds.add(resultId);
    const ranking =
      payload?.rankingDebug &&
      typeof payload.rankingDebug === "object" &&
      !Array.isArray(payload.rankingDebug)
        ? (payload.rankingDebug as SearchRankingDebug)
        : undefined;
    resultScores.push({
      resultId,
      contentId: resultId,
      ftsScore: row.fts_score ?? 0,
      vectorScore: row.vector_score ?? 0,
      ...(ranking ? { ranking } : {}),
    });
  }

  return resultScores;
};

export const mapRankingOnlySearchRows = (
  rows: HybridSearchRow[],
): Omit<SearchExecutionResult, "extraEntities"> => {
  const results: ContentEntity[] = [];
  const chunkMatches: SearchChunkMatch[] = [];
  const rankingMatchedChunksByResultId: Record<string, RankingMatchedChunk[]> =
    {};
  const seenResultIds = new Set<string>();
  const seenChunkMatchKeys = new Set<string>();

  for (const row of rows) {
    const payload =
      row.payload && typeof row.payload === "object"
        ? (row.payload as Record<string, unknown>)
        : undefined;
    const resultId = typeof payload?.id === "string" ? payload.id : undefined;
    const contentEntityId =
      typeof payload?.contentId === "string" ? payload.contentId : undefined;
    const type = typeof payload?.type === "string" ? payload.type : undefined;
    if (!resultId || !contentEntityId || !type) {
      throw new Error("Ranking-only search returned an invalid candidate");
    }

    const rawMatches = Array.isArray(row.matched_source_content_matches)
      ? row.matched_source_content_matches
      : [];

    if (!seenResultIds.has(resultId)) {
      seenResultIds.add(resultId);
      results.push(payload as unknown as ContentEntity);
    }
    for (const rawMatch of rawMatches) {
      if (!rawMatch || typeof rawMatch !== "object") {
        continue;
      }
      const match = rawMatch as Record<string, unknown>;
      const sourceContentEntityId =
        typeof match.sourceContentEntityId === "string"
          ? match.sourceContentEntityId
          : undefined;
      if (!sourceContentEntityId) {
        continue;
      }
      if (typeof match.searchChunkId === "string") {
        const matchedChunks = (rankingMatchedChunksByResultId[resultId] ??= []);
        matchedChunks.push({
          searchChunkId: match.searchChunkId,
          isTitle: match.type === "title",
        });
      }
      const key = `${resultId}:${sourceContentEntityId}`;
      if (seenChunkMatchKeys.has(key)) {
        continue;
      }
      seenChunkMatchKeys.add(key);
      chunkMatches.push({
        resultId,
        contentEntityId,
        sourceContentEntityId,
        namedEntityEvidence: parseNamedEntitySearchEvidence(
          payload?.namedEntityEvidence,
        ).filter(
          (evidence) =>
            evidence.sourceContentEntityId === sourceContentEntityId,
        ),
        evidenceScore:
          typeof match.evidenceScore === "number"
            ? match.evidenceScore
            : undefined,
        contributionScore:
          typeof match.contributionScore === "number"
            ? match.contributionScore
            : undefined,
      });
    }
  }

  return {
    results,
    referencedEntities: [],
    referencedTags: [],
    referencesByContentEntityId: {},
    chunkMatches,
    rankingMatchedChunksByResultId,
    resultScores: collectRpcResultScores(rows),
  };
};

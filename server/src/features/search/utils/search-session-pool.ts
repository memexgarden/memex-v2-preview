import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import {
  type PersistedContentEntityType,
  isPersistedContentEntityType,
} from "@app/common/features/content-entity-types/types";
import type { SearchResultEntity } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { EMBED_MODEL } from "./constants";
import { getContentEntityValue } from "./search-result-entities";
import {
  shouldApplyLexicalTermCoverageBoost,
  applyLexicalTermCoverageBoostWithDiagnostic,
} from "./lexical-coverage-boost";
import { rankByMatchEvidence } from "./rank-by-match-evidence";
import {
  executePreparedSearchEffect,
  type ExecutedPreparedSearchOutput,
} from "./execute-prepared-search";
import { MAX_STREAM_RESULT_CHUNK_MATCHES } from "./search-session-pages";
import type { SearchRetrievalTiming, SearchFlowInput } from "../logic/types";
import {
  SEARCH_SESSION_PAYLOAD_V2,
  type SearchSessionSnapshotPayloadV2,
} from "./types";

// The most chunks per retrieval channel the list is ranked from, and with
// that the most results it can hold. A query with more matches has an
// incomplete list, and requests past its end run fresh searches.
export const SEARCH_SESSION_CANDIDATE_LIMIT = 1000;
export const FIRST_PAGE_CANDIDATE_LIMIT = 512;
const SEARCH_SESSION_CHUNK_MATCHES_PER_RESULT = MAX_STREAM_RESULT_CHUNK_MATCHES;

type SessionPayloadInput = {
  input: SearchFlowInput;
  prepared: PreparedSearchRequest;
  listSearch: ExecutedPreparedSearchOutput;
  ranked: Effect.Success<ReturnType<typeof applyPostRetrievalRanking>>;
  retrievalTiming?: SearchRetrievalTiming;
  libraryChangeMarker?: string;
  signature: string;
  firstPage?: {
    executedSearch: ExecutedPreparedSearchOutput;
    goodMatchResultIds?: ReadonlySet<string>;
    results: SearchResultEntity[];
  };
};

/** The stored form of a ranked list. It fails for a result of an unknown type. */
export const buildSessionPayload = (
  params: SessionPayloadInput,
): Effect.Effect<SearchSessionSnapshotPayloadV2, unknown> =>
  Effect.try({ try: () => toSessionPayload(params), catch: (error) => error });

function toSessionPayload(
  params: SessionPayloadInput,
): SearchSessionSnapshotPayloadV2 {
  const { listSearch, ranked, retrievalTiming } = params;
  // The search whose query plan and rewrite outcome the list keeps.
  const originSearch = params.firstPage?.executedSearch ?? listSearch;
  const executedParams = originSearch.executedSearchParams;
  const resultContentIdsByResultId: Record<string, string> = {};
  const resultTypesByResultId: Record<string, PersistedContentEntityType> = {};
  const addResult = (result: ContentEntity): boolean => {
    const contentId = getContentEntityValue(result, "contentId");
    if (
      typeof contentId !== "string" ||
      !isPersistedContentEntityType(result.type)
    ) {
      return false;
    }
    resultContentIdsByResultId[result.id] = contentId;
    resultTypesByResultId[result.id] = result.type;
    return true;
  };
  for (const result of ranked.results) {
    if (!addResult(result)) {
      throw new Error("Ranked result list holds an invalid result");
    }
  }
  const rankedResultIds = new Set(ranked.results.map((result) => result.id));
  // The first page came from a smaller candidate pool. Its results stay
  // first for its own later pages, also when the full ranking orders them
  // differently or does not hold them.
  const firstPageResultIds = params.firstPage?.results
    .filter((result) => rankedResultIds.has(result.id) || addResult(result))
    .map((result) => result.id);
  const firstPageOnlyResultIds = new Set(
    (firstPageResultIds ?? []).filter(
      (resultId) => !rankedResultIds.has(resultId),
    ),
  );
  const chunkMatchCountByResultId = new Map<string, number>();
  const chunkMatches = [
    ...listSearch.chunkMatches,
    ...(params.firstPage?.executedSearch.chunkMatches ?? []).filter((match) =>
      firstPageOnlyResultIds.has(match.resultId),
    ),
  ].filter((match) => {
    const count = (chunkMatchCountByResultId.get(match.resultId) ?? 0) + 1;
    chunkMatchCountByResultId.set(match.resultId, count);
    return count <= SEARCH_SESSION_CHUNK_MATCHES_PER_RESULT;
  });
  const semanticQueryText =
    executedParams.compiledSearchPlan?.semanticQueryText?.trim();

  return {
    version: SEARCH_SESSION_PAYLOAD_V2,
    baseResultIds: ranked.results.map((result) => result.id),
    ...(ranked.goodMatchResultIds
      ? {
          goodMatchResultIds: [
            ...new Set([
              ...ranked.goodMatchResultIds,
              ...(params.firstPage?.goodMatchResultIds ?? []),
            ]),
          ],
        }
      : {}),
    resultContentIdsByResultId,
    resultTypesByResultId,
    resultScores: [],
    chunkMatches,
    hydration: {
      retrievalMode: listSearch.retrievalDebug.retrievalMode,
      projection: params.prepared.projection,
      searchParams: listSearch.executedSearchParams,
      includeNotes: params.input.includeNotes,
    },
    libraryChangeMarker: params.libraryChangeMarker,
    ...(listSearch.pageMembershipCheckApplied
      ? { pageMembershipCheck: true }
      : {}),
    listComplete:
      retrievalTiming != null &&
      retrievalTiming.candidateLimit > 0 &&
      retrievalTiming.moreCandidates === false &&
      retrievalTiming.results < listSearch.executedSearchParams.limit,
    ...(firstPageResultIds
      ? {
          originRequestHash: params.signature,
          originFirstPageResultIds: firstPageResultIds,
        }
      : {}),
    ...(listSearch.executedSearchParams.queryEmbedding && semanticQueryText
      ? {
          queryEmbeddingText: semanticQueryText,
          queryEmbeddingModel: EMBED_MODEL,
        }
      : {}),
    searchRewriteStatus: originSearch.searchRewriteStatus,
    searchRewriteWarning: originSearch.searchRewriteWarning,
    searchQualityWarning: originSearch.searchQualityWarning,
  };
}

export const executeSessionPool = Effect.fnUntraced(function* (
  prepared: PreparedSearchRequest,
  deps: FunctionHandlerDeps,
  input: SearchFlowInput,
  limit: number,
  pageMembershipCheck: boolean,
) {
  let timing: SearchRetrievalTiming | undefined;
  const search = yield* executePreparedSearchEffect(
    {
      ...prepared,
      offset: 0,
      limit,
      searchParams: { ...prepared.searchParams, offset: 0, limit },
    },
    deps,
    {
      includeExtraEntities: false,
      includeNotes: input.includeNotes,
      rankingOnly: true,
      rankingCandidateLimit: limit,
      pageMembershipCheck,
      onRetrievalTiming: (value) => {
        timing = value;
      },
    },
  );
  if (!search.rankingOnlyApplied)
    return yield* Effect.fail(
      new Error("Session retrieval did not return ranked candidates"),
    );
  const ranked = yield* applyPostRetrievalRanking({
    query: input.query,
    executedSearch: search,
  });
  return { search, ranked, timing };
});

export const applyPostRetrievalRanking = Effect.fnUntraced(function* (params: {
  query?: string;
  sortBy?: SearchFlowInput["sortBy"];
  executedSearch: ExecutedPreparedSearchOutput;
}) {
  const { executedSearch } = params;
  const postRetrievalRankingStartedAt = Date.now();
  const prePaginationCoverageConfig =
    executedSearch.prePaginationCoverageConfig;
  const canRankByWords =
    !prePaginationCoverageConfig &&
    shouldApplyLexicalTermCoverageBoost({
      matchMode: executedSearch.retrievalDebug.executedQuery.matchMode,
      sortBy: params.sortBy,
      rewriteClassification:
        executedSearch.retrievalDebug.searchRewrite?.decision?.classification,
    });
  // A ranking has the evidence of retrieval and no text. Other results have
  // their text.
  const matchRanking =
    canRankByWords && executedSearch.rankingOnlyApplied
      ? rankByMatchEvidence({
          query: executedSearch.retrievalDebug.executedQuery.text,
          results: executedSearch.results,
          resultScores: executedSearch.retrievalDebug.resultScores,
          isOrderedByEvidence:
            executedSearch.retrievalDebug.executedQuery.strictIntentApplied,
        })
      : undefined;
  const coverageBoost = prePaginationCoverageConfig
    ? {
        results: executedSearch.results,
        diagnostic: {
          source: "sql_pre_pagination" as const,
          queryTerms: prePaginationCoverageConfig.internalCoverageTerms,
          applied: true,
          results: [],
        },
      }
    : matchRanking
      ? matchRanking
      : canRankByWords && !executedSearch.rankingOnlyApplied
        ? yield* applyLexicalTermCoverageBoostWithDiagnostic({
            query: executedSearch.retrievalDebug.executedQuery.text,
            results: executedSearch.results,
            coverageEvidenceByResultId:
              executedSearch.lexicalCoverageEvidenceByResultId,
            resultScores: executedSearch.retrievalDebug.resultScores,
          })
        : {
            results: executedSearch.results,
            diagnostic: {
              queryTerms: [],
              applied: false,
              results: [],
            },
          };
  executedSearch.retrievalDebug.lexicalTermCoverageBoost =
    coverageBoost.diagnostic;
  if (executedSearch.retrievalDebug.timings) {
    executedSearch.retrievalDebug.timings.postRetrievalRankingMs =
      Date.now() - postRetrievalRankingStartedAt;
  }

  return {
    results: coverageBoost.results,
    goodMatchResultIds: matchRanking?.goodMatchResultIds,
  };
});

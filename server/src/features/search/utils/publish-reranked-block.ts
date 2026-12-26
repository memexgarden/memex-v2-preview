import type { Effect } from "effect";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import { isPersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type { SearchQualityWarning } from "@app/common/features/cloud-functions/services/types";
import type {
  SearchSessionRankedList,
  SearchSessionWriter,
} from "./search-session-store";
import {
  type SearchSessionStoreInterface,
  SEARCH_SESSION_PAYLOAD_V2,
  type SearchSessionSnapshotPayloadV2,
  type MemorySearchSession,
} from "./types";
import { keepGoodMatches } from "./rank-by-match-evidence";
import type { SearchFlowContext } from "./prepare-search-flow";
import type { RerankedSearchPage } from "./rerank-search-page";
import type { ExecutedPreparedSearchOutput } from "./execute-prepared-search";
import type { selectSearchPageCandidates } from "./select-search-page-candidates";

/** Stores a reranked candidate block in the session that later pages read. */
export function publishRerankedBlock({
  context,
  searchSessionStore,
  rerankSessionKey,
  writer,
  baseline,
  extendingSession,
  rebuildingBlock,
  projection,
  executedSearch,
  pageCandidates,
  rerankedPage,
  goodMatchResultIds,
  searchQualityWarning,
}: {
  context: Pick<
    SearchFlowContext,
    | "input"
    | "userId"
    | "rankingDependsOnTags"
    | "candidateBlockStart"
    | "candidateBlockEnd"
  >;
  searchSessionStore: SearchSessionStoreInterface;
  rerankSessionKey: string;
  writer: SearchSessionWriter;
  baseline: string | undefined;
  extendingSession: SearchSessionRankedList | undefined;
  rebuildingBlock: MemorySearchSession | undefined;
  projection: PreparedSearchRequest["projection"];
  executedSearch: ExecutedPreparedSearchOutput;
  pageCandidates: Pick<
    Effect.Success<ReturnType<typeof selectSearchPageCandidates>>,
    "baseResults" | "basePagedResults" | "resultContentIdsByResultId"
  >;
  rerankedPage: Pick<RerankedSearchPage, "results" | "rerankApplied"> & {
    isJudged: boolean;
    endsList: boolean;
  };
  goodMatchResultIds?: ReadonlySet<string>;
  searchQualityWarning: SearchQualityWarning | undefined;
}):
  | { entry: MemorySearchSession; payload: SearchSessionSnapshotPayloadV2 }
  | undefined {
  const {
    input,
    userId,
    rankingDependsOnTags,
    candidateBlockStart,
    candidateBlockEnd,
  } = context;
  const { baseResults, basePagedResults, resultContentIdsByResultId } =
    pageCandidates;
  let entry: MemorySearchSession | undefined;
  const candidateIds = basePagedResults.map((result) => result.id);
  const candidates = new Set(candidateIds);
  const payload: SearchSessionSnapshotPayloadV2 = {
    version: SEARCH_SESSION_PAYLOAD_V2,
    rankingDependsOnTags,
    libraryChangeMarker:
      extendingSession?.payload.libraryChangeMarker ?? baseline,
    baseResultIds: rerankedPage.results.map((result) => result.id),
    goodMatchResultIds: keepGoodMatches(goodMatchResultIds, candidateIds),
    retrievalDebug: input.debugSearchRetrieval
      ? executedSearch.retrievalDebug
      : undefined,
    rerankedBlock: {
      start: candidateBlockStart,
      candidateIds,
      rerankApplied: rerankedPage.rerankApplied,
      isJudged: rerankedPage.isJudged,
      endsList: rerankedPage.endsList,
    },
    resultContentIdsByResultId: Object.fromEntries(
      basePagedResults.map((result) => [
        result.id,
        resultContentIdsByResultId[result.id] ?? result.id,
      ]),
    ),
    resultTypesByResultId: Object.fromEntries(
      basePagedResults.map((result) => {
        if (!isPersistedContentEntityType(result.type))
          throw new Error(`Unsupported ranked result type ${result.type}`);
        return [result.id, result.type];
      }),
    ),
    resultScores: [],
    chunkMatches: executedSearch.chunkMatches.filter((match) =>
      candidates.has(match.resultId),
    ),
    hydration: {
      retrievalMode: executedSearch.retrievalDebug.retrievalMode,
      projection,
      searchParams: executedSearch.executedSearchParams,
      includeNotes: input.includeNotes,
    },
    searchRewriteStatus: executedSearch.searchRewriteStatus,
    searchRewriteWarning: executedSearch.searchRewriteWarning,
    searchQualityWarning,
  };
  if (extendingSession) {
    const root = extendingSession.payload;
    (root.followingBlocks ??= {})[candidateBlockStart] = payload;
    root.nextBlockStart = candidateBlockEnd;
    entry = extendingSession.entry;
    searchSessionStore.resize(entry);
  } else if (writer.valid()) {
    payload.nextBlockStart = candidateBlockEnd;
    if (candidateBlockStart)
      payload.earlierCandidateIds = baseResults
        .slice(0, candidateBlockStart)
        .map((result) => result.id);
    if (rebuildingBlock) {
      entry = rebuildingBlock;
      entry.state = { status: "ready", payload };
      searchSessionStore.resize(entry);
    } else {
      entry = searchSessionStore.put(userId, rerankSessionKey, {
        status: "ready",
        payload,
      });
    }
  }
  return entry ? { entry, payload } : undefined;
}

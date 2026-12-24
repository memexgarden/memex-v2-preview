import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import {
  isPersistedContentEntityType,
  type PersistedContentEntityType,
} from "@app/common/features/content-entity-types/types";
import type { SearchResultEntity } from "@app/common/features/cloud-functions/services/types";
import type { SearchSessionRankedList } from "./search-session-store";
import type { SearchFlowContext } from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  rankedContentIdsByResultId,
  usesCompactPageEntities,
} from "./search-result-entities";
import type { ExecutedPreparedSearchOutput } from "./execute-prepared-search";
import { selectSavedLibraryPage } from "./hydrate-search-page";

/** Selects the ranked candidates that the requested page is made from. */
export const selectSearchPageCandidates = Effect.fnUntraced(function* ({
  context,
  deps,
  compactCards,
  projection,
  executedSearch,
  rankedResults,
  listBuiltInRequest,
  extendingSession,
}: {
  context: Pick<
    SearchFlowContext,
    | "input"
    | "userId"
    | "shouldRerank"
    | "broadRerank"
    | "candidateBlockStart"
    | "candidateBlockEnd"
    | "blockWidth"
  >;
  deps: FunctionHandlerDeps;
  compactCards: boolean;
  projection: PreparedSearchRequest["projection"];
  executedSearch: ExecutedPreparedSearchOutput;
  rankedResults: ContentEntity[];
  listBuiltInRequest: boolean;
  extendingSession: SearchSessionRankedList | undefined;
}) {
  const {
    input,
    userId,
    shouldRerank,
    broadRerank,
    candidateBlockStart,
    candidateBlockEnd,
    blockWidth,
  } = context;
  const deepCandidateOrder = new Map(
    executedSearch.results.map((result, index) => [result.id, index]),
  );
  // Preserve candidate-pool admission order until the Deep reranker. Sorting
  // mixed retrieval scores here would crowd out semantic candidates again
  // and move already-seen results into later blocks as the pool grows.
  const baseResults = (
    broadRerank
      ? [...rankedResults].sort(
          (left, right) =>
            (deepCandidateOrder.get(left.id) ?? Infinity) -
            (deepCandidateOrder.get(right.id) ?? Infinity),
        )
      : rankedResults
  ) as SearchResultEntity[];
  const resultContentIdsByResultId = rankedContentIdsByResultId(baseResults);
  const resultTypesByResultId: Record<string, PersistedContentEntityType> = {};
  if (executedSearch.rankingOnlyApplied) {
    for (const { id, type } of baseResults) {
      if (!isPersistedContentEntityType(type)) {
        return yield* Effect.fail(
          new Error(
            `Ranking-only search returned unsupported result type ${type}`,
          ),
        );
      }
      resultTypesByResultId[id] = type;
    }
  }
  const admittedIds = extendingSession
    ? new Set([
        ...(extendingSession.payload.earlierCandidateIds ?? []),
        ...[
          extendingSession.payload,
          ...Object.values(extendingSession.payload.followingBlocks ?? {}),
        ].flatMap((block) => block.rerankedBlock?.candidateIds ?? []),
      ])
    : undefined;
  const savedLibraryPageStartedAt = Date.now();
  const savedLibraryPage = executedSearch.pageMembershipCheckApplied
    ? yield* selectSavedLibraryPage({
        deps,
        userId,
        candidateIds: baseResults
          .slice(candidateBlockStart)
          .map((result) => result.id),
        limit: blockWidth,
        resultContentIdsByResultId,
        compact: usesCompactPageEntities(
          compactCards && input.includeChunkContext === true && !shouldRerank,
          projection,
        ),
      })
    : undefined;
  const savedLibraryPageMs = Date.now() - savedLibraryPageStartedAt;
  const savedLibraryPageIds = savedLibraryPage
    ? new Set(savedLibraryPage.resultIds)
    : undefined;
  const basePagedResults = savedLibraryPageIds
    ? baseResults.filter((result) => savedLibraryPageIds.has(result.id))
    : admittedIds
      ? baseResults
          .filter((result) => !admittedIds.has(result.id))
          .slice(0, blockWidth)
      : shouldRerank || listBuiltInRequest
        ? baseResults.slice(candidateBlockStart, candidateBlockEnd)
        : baseResults;
  return {
    baseResults,
    basePagedResults,
    resultContentIdsByResultId,
    resultTypesByResultId,
    savedLibraryPage,
    savedLibraryPageMs,
  };
});

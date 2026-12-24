import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import { countSearchQueryTerms } from "@app/common/features/search/utils";
import type {
  SearchChunkMatchContextsByResultId,
  SearchResultEntity,
  SearchRetrievalDebugResultScore,
} from "@app/common/features/cloud-functions/services/types";
import { isMissingOpenRouterConfigError } from "./embedding-failure";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { getEnv } from "../../core/utils/env";
import {
  type SearchRerankDeps,
  MAX_RERANK_WINDOW,
  isAiBillingError,
} from "../logic/search-rerank-logic";
import {
  summarizeEntityForChunkAwareRerank,
  summarizeLightweightEntityForRerank,
} from "./rerank-candidate-summaries";
import type {
  SearchRerankProfile,
  SearchRerankModelSelection,
} from "../logic/types";
import type {
  RankingMatchedChunk,
  SearchChunkMatch,
  SearchPageRerankModelSelection,
} from "./types";

function isLegacyRerankModelSelection(
  selection: SearchPageRerankModelSelection,
): selection is SearchRerankModelSelection {
  return (
    selection.source === "provider" ||
    (selection.source === "openrouter" &&
      (selection.model === "qwen/qwen3.7-flash" ||
        selection.model === "qwen/qwen3.5-flash-02-23"))
  );
}

type SearchPageRerankDeps = SearchRerankDeps;

function applyRerankOrder(
  results: ContentEntity[],
  rankedIds: string[],
  appendMissingResults = true,
): ContentEntity[] {
  const resultById = new Map(results.map((result) => [result.id, result]));
  const seen = new Set<string>();
  const reordered: ContentEntity[] = [];

  for (const id of rankedIds) {
    if (seen.has(id)) {
      continue;
    }
    const entity = resultById.get(id);
    if (!entity) {
      continue;
    }
    reordered.push(entity);
    seen.add(id);
  }

  if (appendMissingResults) {
    for (const entity of results) {
      if (seen.has(entity.id)) {
        continue;
      }
      reordered.push(entity);
    }
  }

  return reordered;
}

async function rerankSearchResultsWithLLMOutcome(
  deps: SearchRerankDeps,
  params: {
    query: string;
    candidates: ContentEntity[];
    rerankProfile?: SearchRerankProfile;
    chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId;
    rerankModelSelection?: SearchRerankModelSelection;
  },
): Promise<
  | {
      status: "applied";
      results: ContentEntity[];
      rerankModelSelection: SearchRerankModelSelection;
    }
  | {
      status: "invalid_response";
      results: ContentEntity[];
      rerankModelSelection: SearchRerankModelSelection;
    }
> {
  const candidateSummaries = await Promise.all(
    params.candidates.map((entity) =>
      summarizeEntityForChunkAwareRerank(
        entity,
        params.chunkMatchContextsByResultId,
      ),
    ),
  );
  const outcome = await deps.searchWorkflow.rerankCandidates({
    request: deps.request,
    userId: deps.userId,
    query: params.query,
    candidates: candidateSummaries,
    rerankProfile: params.rerankProfile,
    rerankModelSelection: params.rerankModelSelection,
    maxRankedIds: candidateSummaries.length,
  });

  return {
    status: outcome.status,
    results: applyRerankOrder(params.candidates, outcome.rankedIds, false),
    rerankModelSelection: outcome.rerankModelSelection,
  };
}

export async function rerankSearchResultsWithLLM(
  deps: SearchRerankDeps,
  params: {
    query: string;
    candidates: ContentEntity[];
    rerankProfile?: SearchRerankProfile;
    chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId;
    rerankModelSelection?: SearchRerankModelSelection;
  },
): Promise<ContentEntity[]> {
  return (await rerankSearchResultsWithLLMOutcome(deps, params)).results;
}

async function loadChunkMatchContextsForResults(params: {
  deps: SearchRerankDeps;
  chunkMatches: SearchChunkMatch[];
  results: Array<{ id: string }>;
}): Promise<SearchChunkMatchContextsByResultId> {
  const resultIds = new Set(params.results.map((result) => result.id));
  const resultChunkMatches = params.chunkMatches.filter((match) =>
    resultIds.has(match.resultId),
  );
  if (resultChunkMatches.length === 0) {
    return {};
  }

  try {
    return await params.deps.storage.pageInteractions.getSearchChunkMatchContexts(
      {
        matches: resultChunkMatches,
        neighborRadius: 1,
      },
    );
  } catch (error) {
    params.deps.services.logger.error("Failed to load search chunk contexts", {
      error,
    });
    if (resultChunkMatches.some((match) => match.namedEntityEvidence?.length)) {
      throw error;
    }
    return {};
  }
}

/**
 * Fetches each result's first matched title text and first matched text, in
 * match order, by chunk ID. A chunk whose text is blank or gone passes the
 * lookup to that result's next matched chunk.
 */
export async function loadRankingEvidence(params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  resultIds: string[];
  matchedChunksByResultId: Record<string, RankingMatchedChunk[]>;
}): Promise<{
  textByResultId: Record<string, string[]>;
  titleByResultId: Record<string, string>;
}> {
  const textByResultId: Record<string, string[]> = {};
  const titleByResultId: Record<string, string> = {};
  const textByChunkId = new Map<string, string>();
  let lookups = params.resultIds.flatMap((resultId) =>
    (["text", "title"] as const).map((kind) => ({
      resultId,
      kind,
      position: 0,
    })),
  );
  while (lookups.length > 0) {
    const chunkLookups = lookups.flatMap((lookup) => {
      const matchedChunks =
        params.matchedChunksByResultId[lookup.resultId] ?? [];
      const chunk = (
        lookup.kind === "title"
          ? matchedChunks.filter((matched) => matched.isTitle)
          : matchedChunks
      )[lookup.position];
      return chunk ? [{ ...lookup, searchChunkId: chunk.searchChunkId }] : [];
    });
    const unreadChunkIds = [
      ...new Set(
        chunkLookups
          .map((lookup) => lookup.searchChunkId)
          .filter((searchChunkId) => !textByChunkId.has(searchChunkId)),
      ),
    ];
    const rows =
      await params.deps.storage.search.getSearchChunkTexts(unreadChunkIds);
    for (const searchChunkId of unreadChunkIds)
      textByChunkId.set(searchChunkId, "");
    for (const row of rows) textByChunkId.set(row.id, row.text.trim());
    lookups = [];
    for (const lookup of chunkLookups) {
      const text = textByChunkId.get(lookup.searchChunkId);
      if (!text) {
        lookups.push({ ...lookup, position: lookup.position + 1 });
      } else if (lookup.kind === "title") {
        titleByResultId[lookup.resultId] = text;
      } else {
        textByResultId[lookup.resultId] = [text];
      }
    }
  }
  return { textByResultId, titleByResultId };
}

export async function rerankSearchResultPage(params: {
  deps: SearchPageRerankDeps;
  query?: string;
  shouldRerank: boolean;
  shouldFindGoodMatches: boolean;
  rerankWindow: number;
  rerankProfile?: SearchRerankProfile;
  rerankModelSelection?: SearchPageRerankModelSelection;
  results: SearchResultEntity[];
  chunkMatches: SearchChunkMatch[];
  candidateTextByResultId?: Record<string, string[]>;
  resultScores?: SearchRetrievalDebugResultScore[];
  retrievalQuery?: Pick<
    PreparedSearchRequest["searchParams"],
    "queryText" | "queryTextMatchMode" | "strictIntentApplied"
  >;
}): Promise<{
  results: SearchResultEntity[];
  rerankApplied: boolean;
  qualityDegraded: boolean;
  chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId;
  rerankModelSelection?: SearchPageRerankModelSelection;
  /** The reranked results that are about what the query asks for. */
  judgedGoodMatchIds?: string[];
}> {
  const query = params.query?.trim();
  if (!params.shouldRerank || !query || params.results.length <= 1) {
    return {
      results: params.results,
      rerankApplied: false,
      qualityDegraded: false,
      chunkMatchContextsByResultId: {},
    };
  }

  const candidates = params.results.slice(
    0,
    Math.min(params.rerankWindow, MAX_RERANK_WINDOW),
  );
  const rerankProvider = getEnv("SEARCH_RERANK_PROVIDER").trim() || "jev";
  if (rerankProvider !== "jev" && rerankProvider !== "legacy") {
    throw new Error("SEARCH_RERANK_PROVIDER must be jev or legacy");
  }
  const useLightweightCandidateText =
    rerankProvider === "jev" && params.candidateTextByResultId != null;
  const chunkMatchContextsByResultId = useLightweightCandidateText
    ? {}
    : await loadChunkMatchContextsForResults({
        deps: params.deps,
        chunkMatches: params.chunkMatches,
        results: candidates,
      });
  if (rerankProvider === "jev" && params.rerankProfile !== "source-discovery") {
    if (!params.deps.userId) {
      throw new Error("Search reranking requires an authenticated user");
    }
    const candidateSummaries = useLightweightCandidateText
      ? candidates.map((entity) =>
          summarizeLightweightEntityForRerank(
            entity,
            params.candidateTextByResultId?.[entity.id],
          ),
        )
      : await Promise.all(
          candidates.map((entity) =>
            summarizeEntityForChunkAwareRerank(
              entity,
              chunkMatchContextsByResultId,
            ),
          ),
        );
    const billingContext =
      params.deps.aiBillingWorkflow.getRequestUserActionBillingContext({
        request: params.deps.request,
        userId: params.deps.userId,
      });
    const judged = params.shouldFindGoodMatches
      ? params.deps.searchWorkflow
          .findGoodMatchesJev({
            billingContext,
            query,
            candidates: candidateSummaries,
            signal: params.deps.request.signal,
          })
          .then(
            (goodMatchIds) => ({ goodMatchIds }),
            (error: unknown) => ({ error }),
          )
      : { goodMatchIds: [] };
    const outcome = await params.deps.searchWorkflow
      .rerankJev({
        billingContext,
        query,
        candidates: candidateSummaries,
        model:
          params.rerankModelSelection?.source === "typesafe"
            ? params.rerankModelSelection.model
            : undefined,
        signal: params.deps.request.signal,
      })
      .catch((error: unknown) => {
        if (!params.deps.request.signal.aborted) {
          params.deps.services.backendSentry.captureException(error, {
            context: "search:rerank-jev-failed",
            extras: { candidateCount: candidates.length },
          });
        }
        throw error;
      });
    const { rankedIds } = outcome;
    const judgement = await judged;
    if ("error" in judgement && !params.deps.request.signal.aborted) {
      // The words of the query still separate the good matches.
      params.deps.services.backendSentry.captureException(judgement.error, {
        context: "search:judge-matches-failed",
        extras: { candidateCount: candidates.length },
      });
    }
    const retrievalQuery = params.retrievalQuery;
    if (
      retrievalQuery?.strictIntentApplied &&
      retrievalQuery.queryTextMatchMode === "OR" &&
      countSearchQueryTerms(retrievalQuery.queryText ?? "") === 1 &&
      params.resultScores?.length
    ) {
      // For a single required topic, a keyword hit is direct evidence.
      // Use the keyword score from retrieval.
      // Keep Jev's relative order among matches with the same evidence.
      const topicMatchIds = new Set(
        params.resultScores
          .filter(({ ranking }) => (ranking?.ftsScore ?? 0) > 0)
          .map(({ resultId }) => resultId),
      );
      rankedIds.sort(
        (left, right) =>
          Number(topicMatchIds.has(right)) - Number(topicMatchIds.has(left)),
      );
    }
    return {
      results: [
        ...(applyRerankOrder(
          candidates,
          rankedIds,
          false,
        ) as SearchResultEntity[]),
        ...params.results.slice(candidates.length),
      ],
      rerankApplied: true,
      qualityDegraded: false,
      chunkMatchContextsByResultId,
      rerankModelSelection: outcome.rerankModelSelection,
      ...("goodMatchIds" in judgement
        ? {
            judgedGoodMatchIds: [
              ...new Set([...judgement.goodMatchIds, ...outcome.confidentIds]),
            ],
          }
        : {}),
    };
  }

  try {
    const rerankOutcome = await rerankSearchResultsWithLLMOutcome(params.deps, {
      query,
      candidates,
      rerankProfile: params.rerankProfile,
      chunkMatchContextsByResultId,
      rerankModelSelection:
        params.rerankModelSelection &&
        isLegacyRerankModelSelection(params.rerankModelSelection)
          ? params.rerankModelSelection
          : undefined,
    });

    if (rerankOutcome.status === "invalid_response") {
      params.deps.services.backendSentry.captureException(
        new Error("Search rerank provider returned an invalid response"),
        { context: "search:rerank-invalid-response-fallback" },
      );
      return {
        results: params.results,
        rerankApplied: false,
        qualityDegraded: true,
        chunkMatchContextsByResultId,
        rerankModelSelection: rerankOutcome.rerankModelSelection,
      };
    }

    return {
      results: [
        ...(rerankOutcome.results as SearchResultEntity[]),
        ...params.results.slice(candidates.length),
      ],
      rerankApplied: true,
      qualityDegraded: false,
      chunkMatchContextsByResultId,
      rerankModelSelection: rerankOutcome.rerankModelSelection,
    };
  } catch (rerankError) {
    if (isAiBillingError(rerankError)) {
      throw rerankError;
    }
    params.deps.services.logger.error(
      "Search flow rerank error, falling back to default ranking",
      { error: rerankError },
    );
    if (!isMissingOpenRouterConfigError(rerankError)) {
      params.deps.services.backendSentry.captureException(rerankError, {
        context: "search:rerank-provider-fallback",
      });
    }
    return {
      results: params.results,
      rerankApplied: false,
      qualityDegraded: true,
      chunkMatchContextsByResultId,
    };
  }
}

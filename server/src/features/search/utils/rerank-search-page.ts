import { Effect } from "effect";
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
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getEnv } from "../../core/utils/env";
import { readEffect } from "../../core/utils/read-effect";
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

const summarizeCandidates = (
  candidates: ContentEntity[],
  chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId,
) =>
  readEffect(() =>
    Promise.all(
      candidates.map((entity) =>
        summarizeEntityForChunkAwareRerank(
          entity,
          chunkMatchContextsByResultId,
        ),
      ),
    ),
  );

type LegacyRerankInput = {
  query: string;
  candidates: ContentEntity[];
  rerankProfile?: SearchRerankProfile;
  chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId;
  rerankModelSelection?: SearchRerankModelSelection;
};

const rerankSearchResultsWithLLMOutcome = Effect.fnUntraced(function* (
  deps: SearchRerankDeps,
  params: LegacyRerankInput,
): Effect.fn.Return<
  {
    status: "applied" | "invalid_response";
    results: ContentEntity[];
    rerankModelSelection: SearchRerankModelSelection;
  },
  unknown
> {
  const candidateSummaries = yield* summarizeCandidates(
    params.candidates,
    params.chunkMatchContextsByResultId,
  );
  const outcome = yield* readEffect(() =>
    deps.searchWorkflow.rerankCandidates({
      request: deps.request,
      userId: deps.userId,
      query: params.query,
      candidates: candidateSummaries,
      rerankProfile: params.rerankProfile,
      rerankModelSelection: params.rerankModelSelection,
      maxRankedIds: candidateSummaries.length,
    }),
  );

  return {
    status: outcome.status,
    results: applyRerankOrder(params.candidates, outcome.rankedIds, false),
    rerankModelSelection: outcome.rerankModelSelection,
  };
});

export const rerankSearchResultsWithLLM = (
  deps: SearchRerankDeps,
  params: LegacyRerankInput,
): Promise<ContentEntity[]> =>
  runBoundaryEffect(
    rerankSearchResultsWithLLMOutcome(deps, params).pipe(
      Effect.map((outcome) => outcome.results),
    ),
    { signal: deps.request?.signal },
  );

const loadChunkMatchContextsForResults = Effect.fnUntraced(function* (params: {
  deps: SearchRerankDeps;
  chunkMatches: SearchChunkMatch[];
  results: Array<{ id: string }>;
}): Effect.fn.Return<SearchChunkMatchContextsByResultId, unknown> {
  const resultIds = new Set(params.results.map((result) => result.id));
  const resultChunkMatches = params.chunkMatches.filter((match) =>
    resultIds.has(match.resultId),
  );
  if (resultChunkMatches.length === 0) {
    return {};
  }

  return yield* readEffect(() =>
    params.deps.storage.pageInteractions.getSearchChunkMatchContexts({
      matches: resultChunkMatches,
      neighborRadius: 1,
    }),
  ).pipe(
    Effect.catch((error) => {
      params.deps.services.logger.error(
        "Failed to load search chunk contexts",
        { error },
      );
      return resultChunkMatches.some(
        (match) => match.namedEntityEvidence?.length,
      )
        ? Effect.fail(error)
        : Effect.succeed({});
    }),
  );
});

/**
 * Fetches each result's first matched title text and first matched text, in
 * match order, by chunk ID. A chunk whose text is blank or gone passes the
 * lookup to that result's next matched chunk.
 */
export const loadRankingEvidence = Effect.fnUntraced(function* (params: {
  deps: Pick<FunctionHandlerDeps, "storage">;
  resultIds: string[];
  matchedChunksByResultId: Record<string, RankingMatchedChunk[]>;
}): Effect.fn.Return<
  {
    textByResultId: Record<string, string[]>;
    titleByResultId: Record<string, string>;
  },
  unknown
> {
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
    const rows = yield* readEffect(() =>
      params.deps.storage.search.getSearchChunkTexts(unreadChunkIds),
    );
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
});

type RerankPageInput = {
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
};

export type RerankedSearchPage = {
  results: SearchResultEntity[];
  rerankApplied: boolean;
  qualityDegraded: boolean;
  chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId;
  rerankModelSelection?: SearchPageRerankModelSelection;
  /** The reranked results that are about what the query asks for. */
  judgedGoodMatchIds?: string[];
  /** The judge gave no answer, so no result can be named a good match. */
  judgeFailed?: boolean;
};

export const rerankSearchResultPageEffect = Effect.fnUntraced(function* (
  params: RerankPageInput,
): Effect.fn.Return<RerankedSearchPage, unknown> {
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
    return yield* Effect.fail(
      new Error("SEARCH_RERANK_PROVIDER must be jev or legacy"),
    );
  }
  const useLightweightCandidateText =
    rerankProvider === "jev" && params.candidateTextByResultId != null;
  const chunkMatchContextsByResultId = useLightweightCandidateText
    ? {}
    : yield* loadChunkMatchContextsForResults({
        deps: params.deps,
        chunkMatches: params.chunkMatches,
        results: candidates,
      });
  if (rerankProvider === "jev" && params.rerankProfile !== "source-discovery") {
    const { userId } = params.deps;
    if (!userId) {
      return yield* Effect.fail(
        new Error("Search reranking requires an authenticated user"),
      );
    }
    const candidateSummaries = useLightweightCandidateText
      ? candidates.map((entity) =>
          summarizeLightweightEntityForRerank(
            entity,
            params.candidateTextByResultId?.[entity.id],
          ),
        )
      : yield* summarizeCandidates(candidates, chunkMatchContextsByResultId);
    const billingContext =
      params.deps.aiBillingWorkflow.getRequestUserActionBillingContext({
        request: params.deps.request,
        userId,
      });
    const judgeCandidates = readEffect((signal) =>
      params.deps.searchWorkflow.findGoodMatchesJev({
        billingContext,
        query,
        candidates: candidateSummaries,
        signal,
      }),
    ).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          params.deps.services.backendSentry.captureException(error, {
            context: "search:judge-matches-failed",
            extras: { candidateCount: candidates.length },
          });
          return undefined;
        }),
      ),
    );
    const rerankCandidates = readEffect((signal) =>
      params.deps.searchWorkflow.rerankJev({
        billingContext,
        query,
        candidates: candidateSummaries,
        model:
          params.rerankModelSelection?.source === "typesafe"
            ? params.rerankModelSelection.model
            : undefined,
        signal,
      }),
    ).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          params.deps.services.backendSentry.captureException(error, {
            context: "search:rerank-jev-failed",
            extras: { candidateCount: candidates.length },
          });
        }),
      ),
    );
    const [outcome, judgedIds] = yield* Effect.all(
      [
        rerankCandidates,
        params.shouldFindGoodMatches ? judgeCandidates : Effect.succeed([]),
      ],
      { concurrency: "unbounded" },
    );
    const { rankedIds } = outcome;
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
      ...(judgedIds
        ? {
            judgedGoodMatchIds: [
              ...new Set([...judgedIds, ...outcome.confidentIds]),
            ],
          }
        : { judgeFailed: true }),
    };
  }

  return yield* rerankSearchResultsWithLLMOutcome(params.deps, {
    query,
    candidates,
    rerankProfile: params.rerankProfile,
    chunkMatchContextsByResultId,
    rerankModelSelection:
      params.rerankModelSelection &&
      isLegacyRerankModelSelection(params.rerankModelSelection)
        ? params.rerankModelSelection
        : undefined,
  }).pipe(
    Effect.map((rerankOutcome): RerankedSearchPage => {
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
    }),
    Effect.catch((rerankError) => {
      if (isAiBillingError(rerankError)) {
        return Effect.fail(rerankError);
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
      return Effect.succeed<RerankedSearchPage>({
        results: params.results,
        rerankApplied: false,
        qualityDegraded: true,
        chunkMatchContextsByResultId,
      });
    }),
  );
});

export const rerankSearchResultPage = (
  params: RerankPageInput,
): Promise<RerankedSearchPage> =>
  runBoundaryEffect(rerankSearchResultPageEffect(params), {
    signal: params.deps.request?.signal,
  });

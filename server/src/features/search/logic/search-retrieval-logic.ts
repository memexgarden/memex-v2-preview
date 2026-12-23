import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { beginForegroundSearch } from "../utils/qdrant-index-warm-up";
import type { BackendLogicProps } from "../../core/logic/types";
import {
  type createDirectSearchQueries,
  isDirectPgSearchAvailable,
} from "../utils/pg-direct";
import {
  canRankWithPageMembershipCheck,
  canUseDirectQdrantUserScope,
  compileDirectQdrantUserScope,
  compileQdrantSearchScope,
} from "../utils/qdrant-scope";
import { buildQdrantSearchScopeKey } from "../utils/qdrant-scope-key";
import { resolveSearchRetrievalBackend } from "../utils/retrieval-backend";
import {
  normalizeStringArray,
  parseEmbedding,
  record,
} from "../utils/search-retrieval-helpers";
import {
  buildCandidateQueries,
  MAX_GROUP_CANDIDATE_LIMIT,
  readCandidateLimits,
  readSemanticAnchors,
} from "../utils/qdrant-candidate-queries";
import { collectQdrantCandidates } from "../utils/collect-qdrant-candidates";
import {
  hasActiveNamedEntities,
  resolveNamedEntityChunkRequirements,
} from "../utils/named-entity-requirements";
import {
  buildCompositionPayload,
  hasMoreCandidates,
} from "../utils/qdrant-composition";
import type { DirectSearchPgTiming } from "../types";
import type { QdrantContentScope, SearchRetrievalInput } from "./types";

type SearchRetrievalDeps = BackendLogicProps<"searchQdrant", "search"> & {
  directUserScopeEnabled: boolean;
  directQueries: Pick<
    ReturnType<typeof createDirectSearchQueries>,
    "callQdrantRerankCandidatesDirect"
  >;
};

const fromPromise = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** Coordinates retrieval; persistence adapters do not own scope or rollout decisions. */
export class SearchRetrievalLogic extends Logic<SearchRetrievalDeps, object> {
  constructor(deps: SearchRetrievalDeps) {
    super({ deps, initialState: {} });
  }

  execute(
    input: Omit<SearchRetrievalInput, "signal">,
  ): Effect.Effect<unknown, unknown> {
    return Effect.suspend(() => {
      const { payload } = input.params;
      const text =
        typeof payload.p_query_text === "string"
          ? payload.p_query_text.trim()
          : "";
      const embedding = parseEmbedding(payload.p_query_embedding);
      const finish = text || embedding ? beginForegroundSearch() : undefined;
      return this.retrieve(input, text, embedding).pipe(
        Effect.ensuring(Effect.sync(() => finish?.())),
      );
    });
  }

  private readonly retrieve = Effect.fnUntraced(function* (
    this: SearchRetrievalLogic,
    input: Omit<SearchRetrievalInput, "signal">,
    text: string,
    embedding: number[] | undefined,
  ) {
    const { params, context, configuration, onTiming, preResolvedScope } =
      input;
    const startedAt = Date.now();
    const { payload } = params;
    if (typeof payload.p_user_id !== "string")
      throw new Error("Search requires a user");
    const backend = resolveSearchRetrievalBackend(
      payload.p_user_id,
      configuration,
    );
    // Empty-query browsing remains relational; all text/semantic retrieval uses Qdrant.
    if (!text && !embedding) {
      const result = yield* fromPromise((signal) =>
        this.deps.services.search.executeSearchRpc({
          ...context,
          ...params,
          signal,
        }),
      );
      onTiming?.({
        backend: "postgres",
        scopeMs: 0,
        candidateMs: 0,
        compositionMs: Date.now() - startedAt,
        totalMs: Date.now() - startedAt,
        candidateLimit: 0,
        lexicalCandidates: 0,
        vectorCandidates: 0,
        results: Array.isArray(result) ? result.length : 0,
      });
      return result;
    }
    const qdrant = this.deps.storage.searchQdrant;
    if (!qdrant)
      throw new Error(
        "Qdrant search is selected but QDRANT_URL is not configured",
      );
    const scopeStartedAt = Date.now();
    const useDirectUserScope = canUseDirectQdrantUserScope(payload, {
      enabled: this.deps.directUserScopeEnabled,
    });
    let scope: QdrantContentScope;
    if (useDirectUserScope) {
      scope = compileDirectQdrantUserScope(payload.p_user_id);
    } else {
      const requestedScopeKey = buildQdrantSearchScopeKey(payload);
      scope =
        preResolvedScope?.scopeKey === requestedScopeKey
          ? yield* fromPromise(() => preResolvedScope.resolve())
          : compileQdrantSearchScope(
              yield* fromPromise((signal) =>
                this.deps.services.search.executeSearchRpc({
                  ...context,
                  rpcName: "qdrant_search_content_scope_v1",
                  payload: { p_search_params: payload },
                  signal,
                }),
              ),
            );
    }
    const scopeMs = useDirectUserScope ? 0 : Date.now() - scopeStartedAt;
    if (scope.mode === "postgres_content_ids" && !scope.contentIds.length) {
      onTiming?.({
        backend,
        scopeMode: scope.mode,
        scopeMs,
        candidateMs: 0,
        compositionMs: 0,
        totalMs: Date.now() - startedAt,
        candidateLimit: 0,
        lexicalCandidates: 0,
        vectorCandidates: 0,
        results: 0,
      });
      return [];
    }
    const requestedRanking = record(payload.p_ranking_config);
    const coverageTerms =
      requestedRanking.internalOutputMode === "ranking"
        ? normalizeStringArray(requestedRanking.internalCoverageTerms)
        : [];
    // Qdrant's user_ids follow saves asynchronously, so they only skip
    // the library when the caller checks membership per visible page.
    const pageMembershipCheck =
      useDirectUserScope &&
      requestedRanking.internalPageMembershipCheck === true &&
      requestedRanking.internalOutputMode === "ranking" &&
      canRankWithPageMembershipCheck(payload);
    const ranking =
      requestedRanking.internalOutputMode === "ranking"
        ? {
            ...requestedRanking,
            // Postgres reads no text for ranking: it learns the
            // coverage words from internalCoverageTermChunkIds.
            internalCoverageTerms: [],
          }
        : requestedRanking;
    const anchors = readSemanticAnchors(payload.p_anchor_embeddings);
    const { limit, fixedCandidateLimit, ...firstRound } = readCandidateLimits({
      payload,
      ranking,
    });
    let { candidateLimit } = firstRound;
    let candidateMs = 0;
    let compositionMs = 0;
    const directPgTiming: DirectSearchPgTiming = {
      poolAcquireMs: 0,
      transactionSetupMs: 0,
      queryRoundTripMs: 0,
      commitMs: 0,
    };
    while (true) {
      const queries = buildCandidateQueries({
        text,
        embedding,
        scope,
        anchors,
        ranking,
        candidateLimit,
      });
      const candidateStartedAt = Date.now();
      const candidates = yield* fromPromise((signal) =>
        collectQdrantCandidates({
          qdrant,
          queries,
          embedding,
          anchors,
          coverageTerms,
          signal,
        }),
      );
      const matchMode =
        typeof payload.p_query_text_match_mode === "string"
          ? payload.p_query_text_match_mode
          : "OR";
      const requireStrictTextMatch =
        Boolean(text) && matchMode.toUpperCase() !== "OR";
      const activeNamedEntities = hasActiveNamedEntities(ranking);
      const strictNamedEntityChunkRequirements =
        requireStrictTextMatch &&
        embedding &&
        activeNamedEntities &&
        scope.namedEntityContentIds.length > 0
          ? yield* fromPromise((signal) =>
              resolveNamedEntityChunkRequirements({
                qdrant,
                text,
                matchMode,
                payload,
                ranking,
                namedEntityContentIds: scope.namedEntityContentIds,
                dense: candidates.dense,
                signal,
              }),
            )
          : undefined;
      candidateMs += Date.now() - candidateStartedAt;
      // When direct Qdrant user-scoping runs with a pure excluded-content-type
      // scope expression, Qdrant only scopes by user_ids; let Postgres filter
      // the candidate IDs against `v_scope_excluded_content_types`.
      const candidatesInScope =
        !useDirectUserScope || payload.p_scope_expression == null;
      const compositionStartedAt = Date.now();
      const compositionPayload = buildCompositionPayload({
        userId: payload.p_user_id,
        payload,
        ranking,
        candidates,
        coverageTerms,
        strictNamedEntityChunkRequirements,
        candidatesInScope,
        pageMembershipCheck,
      });
      const rpcName =
        ranking.internalOutputMode === "ranking"
          ? "qdrant_rerank_candidates_v1"
          : "qdrant_hybrid_search_v1";
      const usesDirectPg =
        rpcName === "qdrant_rerank_candidates_v1" &&
        isDirectPgSearchAvailable();
      const result = usesDirectPg
        ? yield* this.deps.directQueries.callQdrantRerankCandidatesDirect(
            compositionPayload,
            context,
            (timing) => {
              directPgTiming.poolAcquireMs += timing.poolAcquireMs;
              directPgTiming.transactionSetupMs += timing.transactionSetupMs;
              directPgTiming.queryRoundTripMs += timing.queryRoundTripMs;
              directPgTiming.commitMs += timing.commitMs;
            },
          )
        : yield* fromPromise((signal) =>
            this.deps.services.search.executeSearchRpc({
              ...context,
              rpcName,
              payload: compositionPayload,
              signal,
            }),
          );
      compositionMs += Date.now() - compositionStartedAt;
      if (!Array.isArray(result))
        throw new Error(
          "Qdrant search composition returned an invalid response",
        );
      // A full vector pool can extend well past the SQL relevance
      // cutoff. Only widen it if the last document still qualifies.
      // People and named entities can admit lower-scoring documents.
      const threshold = payload.p_relevance_threshold;
      const checkVectorCutoff =
        fixedCandidateLimit == null &&
        embedding != null &&
        typeof threshold === "number" &&
        !activeNamedEntities &&
        !scope.namedEntityContentIds.length &&
        !normalizeStringArray(payload.p_people_search_terms).length;
      const moreCandidates = hasMoreCandidates({
        queries,
        candidates,
        vectorCutoff: checkVectorCutoff ? threshold : undefined,
      });
      // Refill when ranking evidence or excluded-content-type filtering
      // removes candidates below the requested limit.
      if (
        fixedCandidateLimit == null &&
        result.length < limit &&
        moreCandidates &&
        candidateLimit < MAX_GROUP_CANDIDATE_LIMIT
      ) {
        candidateLimit = Math.min(
          MAX_GROUP_CANDIDATE_LIMIT,
          candidateLimit * 2,
        );
        continue;
      }
      onTiming?.({
        backend,
        scopeMode: scope.mode,
        scopeMs,
        candidateMs,
        compositionMs,
        compositionTransport: usesDirectPg ? "direct-pg" : "postgrest",
        ...(usesDirectPg ? directPgTiming : {}),
        totalMs: Date.now() - startedAt,
        candidateLimit,
        moreCandidates,
        lexicalCandidates: candidates.lexical.length,
        vectorCandidates: candidates.dense.length,
        results: result.length,
      });
      return result;
    }
  });
}

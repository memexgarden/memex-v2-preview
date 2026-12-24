import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { SearchIncludeNotesOption } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { getRequestScopedPageInteractionsStorage } from "./search-retrieval-access";
import {
  executeHybridSearchRpcDirect,
  executeLexicalSearchRpcDirect,
} from "./search-rpc-execution";
import type { SpeculativeSearchPrefetch } from "./search-prefetch";
import type { SearchRetrievalTiming } from "../logic/types";
import type { SearchExecutionResult } from "./types";

/** What one retrieval pass of a prepared search needs besides its parameters. */
export type SearchRetrievalPassContext = {
  prepared: PreparedSearchRequest;
  deps: FunctionHandlerDeps;
  pageInteractionsStorage: ReturnType<
    typeof getRequestScopedPageInteractionsStorage
  >;
  useDirectSearch: boolean;
  rankingOnly: boolean;
  preResolvedScope: SpeculativeSearchPrefetch["scope"];
  options:
    | {
        includeExtraEntities?: boolean;
        includeNotes?: SearchIncludeNotesOption;
        rankingCandidateLimit?: number;
        rankingPoolLimit?: number;
        pageMembershipCheck?: boolean;
        onRetrievalTiming?: (timing: SearchRetrievalTiming) => void;
      }
    | undefined;
};

/** Runs one hybrid retrieval, directly or through the storage. */
export const executeHybridSearchEffect = (
  searchParams: PreparedSearchRequest["searchParams"],
  {
    prepared,
    deps,
    pageInteractionsStorage,
    useDirectSearch,
    rankingOnly,
    preResolvedScope,
    options,
  }: SearchRetrievalPassContext,
): Effect.Effect<SearchExecutionResult, unknown> =>
  Effect.gen(function* () {
    if (useDirectSearch) {
      const directResult = yield* Effect.tryPromise({
        try: () =>
          executeHybridSearchRpcDirect(
            {
              ...prepared,
              searchParams,
            },
            deps,
            {
              includeNotes: options?.includeNotes,
              rankingOnly,
              rankingCandidateLimit: options?.rankingCandidateLimit,
              rankingPoolLimit: options?.rankingPoolLimit,
              onRetrievalTiming: options?.onRetrievalTiming,
              preResolvedScope,
            },
          ),
        catch: (error) => error,
      });

      return {
        results: directResult.results,
        extraEntities: [] as ContentEntity[],
        referencedEntities: directResult.referencedEntities,
        referencedTags: directResult.referencedTags,
        referencesByContentEntityId: directResult.referencesByContentEntityId,
        chunkMatches: directResult.chunkMatches,
        rankingMatchedChunksByResultId:
          directResult.rankingMatchedChunksByResultId,
        lexicalCoverageEvidenceByResultId:
          directResult.lexicalCoverageEvidenceByResultId,
        exactChunkMatchesByResultId: directResult.exactChunkMatchesByResultId,
        resultScores: directResult.resultScores,
      };
    }

    const storageSearchParams = {
      ...searchParams,
      rewriteClassification:
        searchParams.searchRewrite?.debug?.decision?.classification,
    };
    const storageResult = yield* Effect.tryPromise({
      try: () =>
        pageInteractionsStorage.hybridSearch(storageSearchParams, {
          user_id: prepared.userId,
          projection: prepared.projection,
          includeExtraEntities: prepared.searchParams.filters.mediaIntent
            ? false
            : options?.includeExtraEntities,
          includeNotes: options?.includeNotes,
        }),
      catch: (error) => error,
    });
    return { ...storageResult };
  });

/** Runs one lexical retrieval, directly or through the storage. */
export const executeLexicalSearchEffect = (
  searchParams: PreparedSearchRequest["searchParams"],
  {
    prepared,
    deps,
    pageInteractionsStorage,
    useDirectSearch,
    rankingOnly,
    preResolvedScope,
    options,
  }: SearchRetrievalPassContext,
): Effect.Effect<SearchExecutionResult, unknown> =>
  Effect.gen(function* () {
    if (useDirectSearch) {
      const directResult = yield* Effect.tryPromise({
        try: () =>
          executeLexicalSearchRpcDirect(
            {
              ...prepared,
              searchParams,
            },
            deps,
            {
              includeNotes: options?.includeNotes,
              rankingOnly,
              rankingCandidateLimit: options?.rankingCandidateLimit,
              rankingPoolLimit: options?.rankingPoolLimit,
              onRetrievalTiming: options?.onRetrievalTiming,
              preResolvedScope,
              pageMembershipCheck: options?.pageMembershipCheck,
            },
          ),
        catch: (error) => error,
      });

      return {
        results: directResult.results,
        extraEntities: [] as ContentEntity[],
        referencedEntities: directResult.referencedEntities,
        referencedTags: directResult.referencedTags,
        referencesByContentEntityId: directResult.referencesByContentEntityId,
        chunkMatches: directResult.chunkMatches,
        rankingMatchedChunksByResultId:
          directResult.rankingMatchedChunksByResultId,
        lexicalCoverageEvidenceByResultId:
          directResult.lexicalCoverageEvidenceByResultId,
        exactChunkMatchesByResultId: directResult.exactChunkMatchesByResultId,
        resultScores: directResult.resultScores,
        pageMembershipCheckApplied: directResult.pageMembershipCheckApplied,
      };
    }

    const storageSearchParams = {
      ...searchParams,
      rewriteClassification:
        searchParams.searchRewrite?.debug?.decision?.classification,
    };
    const storageResult = yield* Effect.tryPromise({
      try: () =>
        pageInteractionsStorage.lexicalSearch(storageSearchParams, {
          user_id: prepared.userId,
          projection: prepared.projection,
          includeExtraEntities: prepared.searchParams.filters.mediaIntent
            ? false
            : options?.includeExtraEntities,
          includeNotes: options?.includeNotes,
        }),
      catch: (error) => error,
    });
    return {
      ...storageResult,
      resultScores: [],
    };
  });

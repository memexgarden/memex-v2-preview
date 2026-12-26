import { getEnv } from "~/features/core/utils/env";
import { JevSearchQueryClassificationLogic } from "~/features/search/logic/jev-search-query-classification-logic";
import { JevNamedEntityAmbiguityLogic } from "~/features/search/logic/jev-named-entity-ambiguity-logic";
import { JevSearchMatchLogic } from "~/features/search/logic/jev-search-match-logic";
import { JevSearchRerankLogic } from "~/features/search/logic/jev-search-rerank-logic";
import { SearchRerankLogic } from "~/features/search/logic/search-rerank-logic";
import type { JevSearchDeps } from "~/features/search/logic/types";
import type { QdrantChunkIndexingLogicPlugin } from "~/features/search/logic/qdrant-chunk-indexing-logic-plugin";
import type { ProviderRuntimeTaskWorkflow } from "~/features/ai-runtime/types";
import type { BackendLogicProps, FunctionHandlerDeps } from "../handlers/types";
import type { SearchWorkflow } from "../handlers/search-workflow-types";

type SearchIndexing = Pick<
  SearchWorkflow,
  "deleteSearchContentPoints" | "syncSearchContentUserIds"
>;

export function createSearchIndexing(
  chunkIndexing: Pick<QdrantChunkIndexingLogicPlugin, keyof SearchIndexing>,
): SearchIndexing {
  return {
    deleteSearchContentPoints: ({ contentId }) =>
      chunkIndexing.deleteSearchContentPoints({ contentId }),
    syncSearchContentUserIds: ({ contentId }) =>
      chunkIndexing.syncSearchContentUserIds({ contentId }),
  };
}

export function createSearchWorkflow({
  services,
  evaluateJev,
  aiBillingWorkflow,
  executeProviderRuntimeTask,
  chunkIndexing,
  searchIndexing,
  cache,
  searchSessionStore,
  directQdrantUserScopeEnabled,
  getLibraryInvalidationListener,
  searchContentApi,
  getBoundSearchWorkflow,
}: Pick<
  BackendLogicProps<
    never,
    "backendSentry" | "logger" | "openRouter" | "providerRuntime" | "typeSafe"
  >,
  "services"
> &
  Pick<FunctionHandlerDeps, "aiBillingWorkflow"> &
  Pick<
    SearchWorkflow,
    | "cache"
    | "directQdrantUserScopeEnabled"
    | "getLibraryInvalidationListener"
    | "searchContentApi"
    | "searchSessionStore"
  > & {
    evaluateJev: JevSearchDeps["evaluateJev"];
    executeProviderRuntimeTask: ProviderRuntimeTaskWorkflow["executeProviderRuntimeTask"];
    chunkIndexing: Pick<
      QdrantChunkIndexingLogicPlugin,
      | "collectUserSearchIndexTargets"
      | "prepare"
      | "syncDeletedUserSearchIndex"
      | "syncEntity"
    >;
    searchIndexing: SearchIndexing;
    /** The search workflow after its operations are bound to Storage. */
    getBoundSearchWorkflow: () => Pick<
      SearchWorkflow,
      | "retrieve"
      | "resolveSearchFilterViewKeywords"
      | "resolveViewExpressionContentEntityIds"
    >;
  }): SearchWorkflow {
  const functionRegion = getEnv("MEMEX_REGION").trim() || null;
  const jevSearchDeps: JevSearchDeps = {
    storage: {},
    services,
    evaluateJev,
  };
  const jevClassifier = new JevSearchQueryClassificationLogic(jevSearchDeps);
  const jevAmbiguity = new JevNamedEntityAmbiguityLogic(jevSearchDeps);
  const jevRerank = new JevSearchRerankLogic(jevSearchDeps);
  const jevMatch = new JevSearchMatchLogic(jevSearchDeps);
  const searchRerank = new SearchRerankLogic({
    storage: {},
    services,
    aiBillingWorkflow,
    executeProviderRuntimeTask,
  });

  return {
    getLibraryInvalidationListener,
    cache,
    directQdrantUserScopeEnabled,
    retrieve: (input) => getBoundSearchWorkflow().retrieve(input),
    classifyJev: (input) => jevClassifier.classify(input),
    resolveNamedEntityAmbiguityJev: (input) => jevAmbiguity.resolve(input),
    rerankJev: (input) => jevRerank.rerank(input),
    findGoodMatchesJev: (input) => jevMatch.findGoodMatches(input),
    rerankCandidates: (input) => searchRerank.rerankCandidates(input),
    resolveSearchFilterViewKeywords: (input) =>
      getBoundSearchWorkflow().resolveSearchFilterViewKeywords(input),
    resolveViewExpressionContentEntityIds: (input) =>
      getBoundSearchWorkflow().resolveViewExpressionContentEntityIds(input),
    prepareSearchContentChunks: (input) => chunkIndexing.prepare(input),
    syncSearchContentChunks: (input) => chunkIndexing.syncEntity(input),
    searchSessionStore,
    functionRegion,
    collectUserSearchIndexTargets: ({ userId }) =>
      chunkIndexing.collectUserSearchIndexTargets({ userId }),
    deleteSearchContentPoints: searchIndexing.deleteSearchContentPoints,
    searchContentApi,
    syncDeletedUserSearchIndex: ({ ownedContentIds, libraryContentIds }) =>
      chunkIndexing.syncDeletedUserSearchIndex({
        ownedContentIds,
        libraryContentIds,
      }),
    syncSearchContentUserIds: searchIndexing.syncSearchContentUserIds,
  };
}

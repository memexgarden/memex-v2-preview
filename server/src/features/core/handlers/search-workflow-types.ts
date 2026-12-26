import type { Effect } from "effect";
import type { SearchEntitiesFilters } from "@app/common/features/search/types";
import type { ProviderRuntimeTaskWorkflow } from "../../ai-runtime/types";
import type { ViewKeywordOperations } from "../../search/types";
import type { BackendDatabaseClient } from "../database/database";
import type { BackendStorageModules } from "../types";
import type { FunctionHandlerDeps } from "./types";
import type {
  JevNamedEntityAmbiguityLogicInterface,
  JevSearchQueryClassificationLogicInterface,
  JevSearchMatchLogicInterface,
  JevSearchRerankLogicInterface,
  QdrantChunkIndexingLogicPluginInterface,
  SearchRerankLogicInterface,
  SearchRetrievalInput,
  SearchContentApiLogicInterface,
} from "../../search/logic/types";
import type {
  SearchL1CacheInterface,
  LibraryInvalidationListenerInterface,
  SearchSessionStoreInterface,
} from "../../search/utils/types";
import type { LandingDemoOperations } from "../../demo-mode/types";
import type { PageContentOperations } from "../../page-interactions/types";
import type { ContentProcessingOperations } from "../../content-processing/types";
import type { FeatureFlagOperations } from "../../feature-flags/types";
import type { QueryTrackingOperations } from "../../query-tracking/types";
import type { ApiRoutingOperations } from "../../self-hosting/types";
import type { ViewReadAccessCacheOperations } from "../../views/types";
import type {
  ExecuteViewSearchInput,
  ExecuteViewSearchOutput,
} from "@app/common/features/views/types";
import type {
  JevEvaluationLogicDeps,
  JevEvaluationLogicInterface,
} from "../../typesafe/types";
import type { SearchRetrievalExecutor } from "@app/common/features/page-interactions/types";

export type SearchContentIndexingOperation<
  Method extends
    | "collectUserSearchIndexTargets"
    | "deleteSearchContentPoints"
    | "syncDeletedUserSearchIndex"
    | "syncSearchContentUserIds",
> = (
  input: Parameters<QdrantChunkIndexingLogicPluginInterface[Method]>[0] & {
    deps: {
      storage: Pick<BackendStorageModules, "search" | "searchQdrant">;
    };
  },
) => ReturnType<QdrantChunkIndexingLogicPluginInterface[Method]>;

export type SearchWorkflow = {
  getLibraryInvalidationListener: () => LibraryInvalidationListenerInterface;
  searchSessionStore: SearchSessionStoreInterface;
  functionRegion: string | null;
  searchContentApi: SearchContentApiLogicInterface["execute"];
  prepareSearchContentChunks: QdrantChunkIndexingLogicPluginInterface["prepare"];
  syncSearchContentChunks: QdrantChunkIndexingLogicPluginInterface["syncEntity"];
  cache: Pick<
    SearchL1CacheInterface,
    "getOrLoadRewrite" | "setRewrite" | "getOrLoadEmbedding" | "setEmbedding"
  >;
  directQdrantUserScopeEnabled: boolean;
  retrieve: (input: SearchRetrievalInput) => Promise<unknown>;
  classifyJev: JevSearchQueryClassificationLogicInterface["classify"];
  resolveNamedEntityAmbiguityJev: JevNamedEntityAmbiguityLogicInterface["resolve"];
  rerankJev: JevSearchRerankLogicInterface["rerank"];
  findGoodMatchesJev: JevSearchMatchLogicInterface["findGoodMatches"];
  rerankCandidates: SearchRerankLogicInterface["rerankCandidates"];
  resolveSearchFilterViewKeywords: <T extends SearchEntitiesFilters>(input: {
    userId: string;
    filters: T;
    signal?: AbortSignal;
  }) => Promise<T>;
  resolveViewExpressionContentEntityIds: (
    input: Omit<
      Parameters<
        ViewKeywordOperations["resolveViewExpressionContentEntityIds"]
      >[0],
      "viewStorage" | "qdrant" | "ownerLibraryIds"
    > & { signal?: AbortSignal },
  ) => Promise<string[]>;
  collectUserSearchIndexTargets: SearchContentIndexingOperation<"collectUserSearchIndexTargets">;
  deleteSearchContentPoints: SearchContentIndexingOperation<"deleteSearchContentPoints">;
  syncDeletedUserSearchIndex: SearchContentIndexingOperation<"syncDeletedUserSearchIndex">;
  syncSearchContentUserIds: SearchContentIndexingOperation<"syncSearchContentUserIds">;
};

export type SearchRuntimeWorkflow = {
  resolveLandingDemoOwnerUserId: LandingDemoOperations["resolveLandingDemoOwnerUserId"];
  resolveMediaRangeTextFromYoutubeEntity: PageContentOperations["resolveMediaRangeTextFromYoutubeEntity"];
  normalizeWebContentEntitiesForResponse: PageContentOperations["normalizeWebContentEntitiesForResponse"];
  markContentProcessingStageCompleted: ContentProcessingOperations["markContentProcessingStageCompleted"];
  markContentProcessingStageFailed: ContentProcessingOperations["markContentProcessingStageFailed"];
  markContentProcessingStageRunning: ContentProcessingOperations["markContentProcessingStageRunning"];
  markContentProcessingStageSkipped: ContentProcessingOperations["markContentProcessingStageSkipped"];
  patchContentProcessingResult: ContentProcessingOperations["patchContentProcessingResult"];
  isFeatureEnabledForUser: FeatureFlagOperations["isFeatureEnabledForUser"];
  executeProviderRuntimeTask: ProviderRuntimeTaskWorkflow["executeProviderRuntimeTask"];
  recordUserQueryEvent: QueryTrackingOperations["recordUserQueryEvent"];
  resolveApiRouting: ApiRoutingOperations["resolveApiRouting"];
  clearViewReadAccessCache: ViewReadAccessCacheOperations["clearViewReadAccessCache"];
  invalidateViewReadAccessCache: ViewReadAccessCacheOperations["invalidateViewReadAccessCache"];
  assertViewsAccessible: (
    deps: FunctionHandlerDeps,
    viewIds: string[],
  ) => Effect.Effect<void, unknown>;
  readsViewAsVisitor: (
    deps: FunctionHandlerDeps,
    viewId: string,
  ) => Effect.Effect<boolean, unknown>;
  executeViewSearch: (
    deps: FunctionHandlerDeps,
    input: ExecuteViewSearchInput,
  ) => Effect.Effect<ExecuteViewSearchOutput, unknown>;
  createJevEvaluator: (
    deps: JevEvaluationLogicDeps,
  ) => Pick<
    JevEvaluationLogicInterface,
    "evaluate" | "hasApiKey" | "forBillingContext"
  >;
  createScopedPageInteractionsStorage: (
    deps: FunctionHandlerDeps,
    db: BackendDatabaseClient,
    executor: SearchRetrievalExecutor,
  ) => BackendStorageModules["pageInteractions"];
};

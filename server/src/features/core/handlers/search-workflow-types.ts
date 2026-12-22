import type { SearchEntitiesFilters } from "@app/common/features/search/types";
import type { ProviderRuntimeTaskWorkflow } from "../../ai-runtime/types";
import type {
  resolveSearchFilterViewKeywords,
  resolveViewExpressionContentEntityIds,
} from "../../search/utils/qdrant-view-keywords";
import type { BackendDatabaseClient } from "../database/database";
import type { BackendStorageModules } from "../types";
import type { FunctionHandlerDeps } from "./types";
import type {
  JevNamedEntityAmbiguityLogicInterface,
  JevSearchQueryClassificationLogicInterface,
  JevSearchRerankLogicInterface,
  QdrantChunkIndexingLogicPluginInterface,
  SearchRerankLogicInterface,
  SearchRetrievalLogicInterface,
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
import type { SearchRetrievalExecutor } from "@app/common/features/page-interactions/storage";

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
  retrieve: SearchRetrievalLogicInterface["execute"];
  classifyJev: JevSearchQueryClassificationLogicInterface["classify"];
  resolveNamedEntityAmbiguityJev: JevNamedEntityAmbiguityLogicInterface["resolve"];
  rerankJev: JevSearchRerankLogicInterface["rerank"];
  rerankCandidates: SearchRerankLogicInterface["rerankCandidates"];
  resolveSearchFilterViewKeywords: <T extends SearchEntitiesFilters>(
    input: Omit<
      Parameters<typeof resolveSearchFilterViewKeywords<T>>[0],
      "viewStorage" | "qdrant"
    >,
  ) => Promise<T>;
  resolveViewExpressionContentEntityIds: (
    input: Omit<
      Parameters<typeof resolveViewExpressionContentEntityIds>[0],
      "viewStorage" | "qdrant"
    >,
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
  ) => Promise<void>;
  executeViewSearch: (
    deps: FunctionHandlerDeps,
    input: ExecuteViewSearchInput,
  ) => Promise<ExecuteViewSearchOutput>;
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

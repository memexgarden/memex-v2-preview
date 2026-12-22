import type { SearchEntitiesFilters } from "@app/common/features/search/types";
import type { ProviderRuntimeTaskWorkflow } from "../../ai-runtime/types";
import type { JevNamedEntityAmbiguityLogic } from "../../search/logic/jev-named-entity-ambiguity-logic";
import type { JevSearchQueryClassificationLogic } from "../../search/logic/jev-search-query-classification-logic";
import type { JevSearchRerankLogic } from "../../search/logic/jev-search-rerank-logic";
import type { QdrantChunkIndexingLogicPlugin } from "../../search/logic/qdrant-chunk-indexing-logic-plugin";
import type { SearchRerankLogic } from "../../search/logic/search-rerank-logic";
import type { SearchRetrievalLogic } from "../../search/logic/search-retrieval-logic";
import type {
  resolveSearchFilterViewKeywords,
  resolveViewExpressionContentEntityIds,
} from "../../search/utils/qdrant-view-keywords";
import type { SearchL1Cache } from "../../search/utils/search-l1-cache";
import type { BackendDatabaseClient } from "../database/database";
import type { BackendStorageModules } from "../storage/types";
import type { FunctionHandlerDeps } from "./types";

export type SearchContentIndexingOperation<
  Method extends
    | "collectUserSearchIndexTargets"
    | "deleteSearchContentPoints"
    | "syncDeletedUserSearchIndex"
    | "syncSearchContentUserIds",
> = (
  input: Parameters<QdrantChunkIndexingLogicPlugin[Method]>[0] & {
    deps: {
      storage: Pick<BackendStorageModules, "search" | "searchQdrant">;
    };
  },
) => ReturnType<QdrantChunkIndexingLogicPlugin[Method]>;

export type SearchWorkflow = {
  getLibraryInvalidationListener: () => import("../../search/utils/library-invalidation-listener").LibraryInvalidationListener;
  searchSessionStore: import("../../search/utils/search-session-store").SearchSessionStore;
  functionRegion: string | null;
  searchContentApi: import("../../search/logic/search-content-api-logic").SearchContentApiLogic["execute"];
  prepareSearchContentChunks: QdrantChunkIndexingLogicPlugin["prepare"];
  syncSearchContentChunks: QdrantChunkIndexingLogicPlugin["syncEntity"];
  cache: Pick<
    SearchL1Cache,
    "getOrLoadRewrite" | "setRewrite" | "getOrLoadEmbedding" | "setEmbedding"
  >;
  directQdrantUserScopeEnabled: boolean;
  retrieve: SearchRetrievalLogic["execute"];
  classifyJev: JevSearchQueryClassificationLogic["classify"];
  resolveNamedEntityAmbiguityJev: JevNamedEntityAmbiguityLogic["resolve"];
  rerankJev: JevSearchRerankLogic["rerank"];
  rerankCandidates: SearchRerankLogic["rerankCandidates"];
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
  resolveLandingDemoOwnerUserId: typeof import("../../demo-mode/utils/landing-demo").resolveLandingDemoOwnerUserId;
  resolveMediaRangeTextFromYoutubeEntity: typeof import("../../page-interactions/utils/media-range-selector-text").resolveMediaRangeTextFromYoutubeEntity;
  normalizeWebContentEntitiesForResponse: typeof import("../../page-interactions/utils/normalize-web-content-entity").normalizeWebContentEntitiesForResponse;
  markContentProcessingStageCompleted: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageCompleted;
  markContentProcessingStageFailed: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageFailed;
  markContentProcessingStageRunning: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageRunning;
  markContentProcessingStageSkipped: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageSkipped;
  patchContentProcessingResult: typeof import("../../content-processing/utils/processing-requests").patchContentProcessingResult;
  isFeatureEnabledForUser: typeof import("../../feature-flags/logic/feature-flags-logic").isFeatureEnabledForUser;
  executeProviderRuntimeTask: ProviderRuntimeTaskWorkflow["executeProviderRuntimeTask"];
  recordUserQueryEvent: typeof import("../../query-tracking/utils/record-user-query-event").recordUserQueryEvent;
  resolveApiRouting: typeof import("../../self-hosting/runtime/api-routing").resolveApiRouting;
  clearViewReadAccessCache: typeof import("../../views/logic/view-read-access-logic").clearViewReadAccessCache;
  invalidateViewReadAccessCache: typeof import("../../views/logic/view-read-access-logic").invalidateViewReadAccessCache;
  assertViewsAccessible: (
    deps: FunctionHandlerDeps,
    viewIds: string[],
  ) => Promise<void>;
  executeViewSearch: (
    deps: FunctionHandlerDeps,
    input: import("@app/common/features/views/types").ExecuteViewSearchInput,
  ) => Promise<
    import("@app/common/features/views/types").ExecuteViewSearchOutput
  >;
  createJevEvaluator: (
    deps: ConstructorParameters<
      typeof import("../../typesafe/logic/jev-evaluation-logic").JevEvaluationLogic
    >[0],
  ) => Pick<
    import("../../typesafe/logic/jev-evaluation-logic").JevEvaluationLogic,
    "evaluate" | "hasApiKey" | "forBillingContext"
  >;
  createScopedPageInteractionsStorage: (
    deps: FunctionHandlerDeps,
    db: BackendDatabaseClient,
    executor: import("@app/common/features/page-interactions/storage").SearchRetrievalExecutor,
  ) => BackendStorageModules["pageInteractions"];
};

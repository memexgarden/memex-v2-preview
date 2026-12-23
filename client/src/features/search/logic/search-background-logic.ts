import { Effect } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { createEmptySearchResultsRelatedContent } from "../utils/enrich-search-results-related-content";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { CommonAppDependencies } from "@/features/core/live/setup/types";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import {
  DEFAULT_SEARCH_FILTERS,
  DEFAULT_SEARCH_LIMIT,
} from "@app/common/features/search/utils/search-constants";
import { SearchEntitiesFilters } from "@app/common/features/search/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  NamedEntityFeedbackType,
  NamedEntityFilterCursor,
} from "@app/common/features/named-entities/types";
import type {
  SearchBackgroundContentInput,
  SearchBackgroundRemoteInterface,
  SearchRelatedEntitiesForResults,
  SearchRelatedAnnotationsForResults,
  SearchResultsRelatedContent,
  SearchResultNotePresenceResult,
} from "./types";
import { LogicWithRPC } from "../../core/utils/rpc/logic-with-rpc";
import type {
  SearchContentRawOutput,
  SearchStreamEvent,
} from "@app/common/features/cloud-functions/services/types";
import { collectStreamedSearch } from "../utils/collect-streamed-search";
import { loadSearchResultsRelatedContent } from "../utils/load-search-results-related-content";
import {
  buildSearchFunctionInput,
  toSearchContentOutput,
} from "../utils/search-function-request";
import { createSharedLinkRequests } from "../utils/shared-link-requests";
import { streamSearchContent } from "../utils/stream-search-content";
import {
  isAnonymousDashboardStreamSearch,
  isDirectAuthenticatedLexicalSearch,
  withExperimentalCoverageRanking,
} from "../utils/stream-search-request";
import { createViewRequests } from "../utils/view-requests";

type Input<Name extends keyof SearchBackgroundRemoteInterface> = Parameters<
  Extract<SearchBackgroundRemoteInterface[Name], (...args: never[]) => unknown>
>[0];

export interface SearchLogicState {
  loadState: TaskState;
  initializeAuthState: TaskState;
  initializeAuthError: string | null;
}

export interface Dependencies extends CommonAppDependencies {
  services: CommonAppDependencies["services"] & {
    logger: LoggerServiceInterface;
  };
  getExperimentalCoverageRankingEnabled?: () => Promise<boolean>;
}

export class SearchBackgroundLogic extends LogicWithRPC<
  Dependencies,
  SearchLogicState,
  void,
  SearchBackgroundRemoteInterface
> {
  private unsubscribeFromAuthState: (() => void) | null = null;
  private warmUpSearchPromise: Promise<void> | null = null;

  private readonly sharedLinkRequests = createSharedLinkRequests(this.deps);
  private readonly viewRequests = createViewRequests(this.deps);

  createSharedSearchScope = this.sharedLinkRequests.createSharedSearchScope;
  ensureSharedLibraryEntryLink =
    this.sharedLinkRequests.ensureSharedLibraryEntryLink;
  createSharedLibraryEntryInvite =
    this.sharedLinkRequests.createSharedLibraryEntryInvite;
  claimSharedResourceInvite = this.sharedLinkRequests.claimSharedResourceInvite;
  resolveSharedInvite = this.sharedLinkRequests.resolveSharedInvite;
  getSharedResource = this.sharedLinkRequests.getSharedResource;
  executeSharedSearch(params: Input<"executeSharedSearch">) {
    return this.withRpcReadSignal((signal) =>
      this.sharedLinkRequests.executeSharedSearch(params, signal),
    );
  }
  getSharedSearchScope = this.sharedLinkRequests.getSharedSearchScope;
  listSharedSearchLinks(params: Input<"listSharedSearchLinks">) {
    return this.withRpcReadSignal((signal) =>
      this.sharedLinkRequests.listSharedSearchLinks(params, signal),
    );
  }
  listSharedLibraryEntryLinks(params: Input<"listSharedLibraryEntryLinks">) {
    return this.withRpcReadSignal((signal) =>
      this.sharedLinkRequests.listSharedLibraryEntryLinks(params, signal),
    );
  }
  listSharedNoteSourcesForContent(
    params: Input<"listSharedNoteSourcesForContent">,
  ) {
    return this.withRpcReadSignal((signal) =>
      this.sharedLinkRequests.listSharedNoteSourcesForContent(params, signal),
    );
  }
  listSharedResourceGrants(params: Input<"listSharedResourceGrants">) {
    return this.withRpcReadSignal((signal) =>
      this.sharedLinkRequests.listSharedResourceGrants(params, signal),
    );
  }
  listVisitedSharedSearchLinks(params: Input<"listVisitedSharedSearchLinks">) {
    return this.withRpcReadSignal((signal) =>
      this.sharedLinkRequests.listVisitedSharedSearchLinks(params, signal),
    );
  }
  deleteSharedSearchLink = this.sharedLinkRequests.deleteSharedSearchLink;
  deleteSharedLibraryEntryLink =
    this.sharedLinkRequests.deleteSharedLibraryEntryLink;
  deleteSharedResourceGrant = this.sharedLinkRequests.deleteSharedResourceGrant;
  updateSharedSearchLinkMetadata =
    this.sharedLinkRequests.updateSharedSearchLinkMetadata;
  updateSharedLibraryEntryLinkMetadata =
    this.sharedLinkRequests.updateSharedLibraryEntryLinkMetadata;
  updateSharedLibraryEntryLinkPermission =
    this.sharedLinkRequests.updateSharedLibraryEntryLinkPermission;
  deleteVisitedSharedSearchLink =
    this.sharedLinkRequests.deleteVisitedSharedSearchLink;
  updateVisitedSharedSearchLinkAlias =
    this.sharedLinkRequests.updateVisitedSharedSearchLinkAlias;
  createView = this.viewRequests.createView;
  updateView = this.viewRequests.updateView;
  deleteView = this.viewRequests.deleteView;
  getView(params: Input<"getView">) {
    return this.withRpcReadSignal((signal) =>
      this.viewRequests.getView(params, signal),
    );
  }
  joinView = this.viewRequests.joinView;
  listViews(_params: Input<"listViews">) {
    return this.withRpcReadSignal((signal) =>
      this.viewRequests.listViews(signal),
    );
  }
  shareView = this.viewRequests.shareView;
  deleteSharedViewLink = this.viewRequests.deleteSharedViewLink;

  remoteInterface: SearchBackgroundRemoteInterface = {
    searchContent: this.searchContent,
    createSharedSearchScope: this.createSharedSearchScope,
    ensureSharedLibraryEntryLink: this.ensureSharedLibraryEntryLink,
    createSharedLibraryEntryInvite: this.createSharedLibraryEntryInvite,
    claimSharedResourceInvite: this.claimSharedResourceInvite,
    resolveSharedInvite: this.resolveSharedInvite,
    executeSharedSearch: this.executeSharedSearch,
    getSharedResource: this.getSharedResource,
    getSharedSearchScope: this.getSharedSearchScope,
    listSharedLibraryEntryLinks: this.listSharedLibraryEntryLinks,
    listSharedNoteSourcesForContent: this.listSharedNoteSourcesForContent,
    listSharedResourceGrants: this.listSharedResourceGrants,
    listSharedSearchLinks: this.listSharedSearchLinks,
    listVisitedSharedSearchLinks: this.listVisitedSharedSearchLinks,
    deleteSharedLibraryEntryLink: this.deleteSharedLibraryEntryLink,
    deleteSharedResourceGrant: this.deleteSharedResourceGrant,
    deleteSharedSearchLink: this.deleteSharedSearchLink,
    updateSharedLibraryEntryLinkMetadata:
      this.updateSharedLibraryEntryLinkMetadata,
    updateSharedLibraryEntryLinkPermission:
      this.updateSharedLibraryEntryLinkPermission,
    updateSharedSearchLinkMetadata: this.updateSharedSearchLinkMetadata,
    deleteVisitedSharedSearchLink: this.deleteVisitedSharedSearchLink,
    updateVisitedSharedSearchLinkAlias: this.updateVisitedSharedSearchLinkAlias,
    createView: this.createView,
    updateView: this.updateView,
    deleteView: this.deleteView,
    getView: this.getView,
    joinView: this.joinView,
    listViews: this.listViews,
    shareView: this.shareView,
    deleteSharedViewLink: this.deleteSharedViewLink,
    streamSearchContent: this.streamSearchContent,
    warmUpSearch: this.warmUpSearch,
    enrichSearchResultsRelatedContent: this.enrichSearchResultsRelatedContent,
    getNamedEntityFilterOptions: this.getNamedEntityFilterOptions,
    getWebDomainFilterOptions: this.getWebDomainFilterOptions,
    submitNamedEntityFeedback: this.submitNamedEntityFeedback,
    loadSearchRelatedAnnotationsForResults:
      this.loadSearchRelatedAnnotationsForResults,
    loadSearchResultNotePresence: this.loadSearchResultNotePresence,
    loadSearchAnnotationRelatedEntities:
      this.loadSearchAnnotationRelatedEntities,
    loadSearchExtraEntities: this.loadSearchExtraEntities,
    getNonPrivateContentEntitiesByIds: this.getNonPrivateContentEntitiesByIds,
    getLatestEntities: this.getLatestEntities,
    events: this.events,
  };

  constructor(deps: Dependencies) {
    super({
      deps,
      initialState: {
        loadState: "pristine",
        initializeAuthState: "pristine",
        initializeAuthError: null,
      },
    });
  }

  protected async onInitialize() {
    if (!this.unsubscribeFromAuthState) {
      this.unsubscribeFromAuthState =
        this.deps.services.auth.onAuthStateChanged((nextUser) => {
          if (!nextUser || this.signal.aborted) {
            return;
          }
          this.unsubscribeFromAuthState?.();
          this.unsubscribeFromAuthState = null;
          this.setState({ loadState: "success" });
        });
    }
    await this.executeTask("initializeAuth", async () => {
      try {
        const user = await this.deps.services.auth.getCurrentUser();
        if (!user || this.signal.aborted) {
          return;
        }

        this.unsubscribeFromAuthState?.();
        this.unsubscribeFromAuthState = null;
        this.setState({ loadState: "success" });
      } catch (error) {
        if (this.signal.aborted) {
          return;
        }
        this.deps.services.logger.error(
          "Failed to initialize search auth state",
          { error },
        );
        this.setState({ loadState: "error" });
        throw error;
      }
    });
  }

  protected async onCleanup() {
    this.unsubscribeFromAuthState?.();
    this.unsubscribeFromAuthState = null;
  }

  async getLatestEntities(params: {
    limit?: number;
    startAfterTime?: number;
    filters?: SearchEntitiesFilters;
    twitterBotDashboardTid?: string;
    demoSlug?: string;
  }): Promise<ContentEntity[]> {
    const user = await this.deps.services.auth.getCurrentUser();
    const twitterBotDashboardTid =
      params.twitterBotDashboardTid?.trim() || undefined;
    const demoSlug = params.demoSlug?.trim() || undefined;

    if (!user && !twitterBotDashboardTid && !demoSlug) {
      return [];
    }

    const filters = params.filters ?? DEFAULT_SEARCH_FILTERS;
    const timeRange = { ...filters.timeRange };

    // Keep cursor pagination semantics: fetch entities strictly older than
    // the cursor timestamp to avoid duplicates across pages.
    if (params.startAfterTime != null) {
      const cursorEndTime = params.startAfterTime - 1;
      timeRange.end =
        timeRange.end != null
          ? Math.min(timeRange.end, cursorEndTime)
          : cursorEndTime;
    }

    const { results } = await this.searchContent({
      tag_ids: filters.tag_ids,
      tagMatchStrategy: filters.tagMatchStrategy,
      contentTypes: filters.contentTypes,
      siteDomains: filters.siteDomains,
      contentEntityIds: filters.contentEntityIds,
      namedEntityIds: filters.namedEntityIds,
      timeRange,
      dateBasis: filters.dateBasis,
      sortBy: filters.sortBy,
      limit: params.limit ?? DEFAULT_SEARCH_LIMIT,
      offset: 0,
      twitterBotDashboardTid,
      demoSlug,
    });

    return results;
  }

  async loadSearchExtraEntities(params: {
    results: ContentEntity[];
  }): Promise<SearchRelatedEntitiesForResults> {
    const relatedContent = await this.enrichSearchResultsRelatedContent(params);

    return {
      extraEntities: relatedContent.extraEntities,
      referencesByContentEntityId: relatedContent.referencesByContentEntityId,
    };
  }

  async enrichSearchResultsRelatedContent(params: {
    results: ContentEntity[];
    includeTags?: boolean;
    includeNotes?: boolean;
    includeNamedEntities?: boolean;
  }): Promise<SearchResultsRelatedContent> {
    const { auth } = this.deps.services;
    const storage = this.deps.storage.pageInteractions;
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen(function* () {
          const user = yield* Effect.tryPromise({
            try: () => auth.getCurrentUser(),
            catch: (error) => error,
          });
          if (!user || params.results.length === 0)
            return createEmptySearchResultsRelatedContent();
          return yield* Effect.tryPromise({
            try: () =>
              loadSearchResultsRelatedContent({
                ...params,
                storage,
                userId: user.uid,
              }),
            catch: (error) => error,
          });
        }),
        signal,
      ),
    );
  }

  async getNamedEntityFilterOptions(params: {
    query?: string;
    limit?: number;
    cursor?: NamedEntityFilterCursor;
  }) {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      return { options: [], hasMore: false };
    }
    return this.deps.services.cloudFunctions.callFunction(
      "search-named-entity-filter-options",
      {
        query: params.query,
        limit: params.limit,
        cursor: params.cursor,
      },
    );
  }

  async getWebDomainFilterOptions(params: {
    query?: string;
    limit?: number;
    offset?: number;
  }) {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      return [];
    }
    return this.deps.storage.pageInteractions.getWebDomainFilterOptions({
      user_id: user.uid,
      query: params.query,
      limit: params.limit,
      offset: params.offset,
    });
  }

  async submitNamedEntityFeedback(params: {
    contentEntityId: string;
    namedEntityId: string;
    feedbackType: NamedEntityFeedbackType;
    details?: string;
  }): Promise<void> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("User not authenticated");
    }
    await this.deps.storage.pageInteractions.submitNamedEntityFeedback({
      user_id: user.uid,
      ...params,
    });
  }

  async loadSearchRelatedAnnotationsForResults(params: {
    results: ContentEntity[];
  }): Promise<SearchRelatedAnnotationsForResults> {
    const relatedContent = await this.enrichSearchResultsRelatedContent({
      ...params,
      includeNotes: true,
    });

    return {
      annotationEntities: relatedContent.annotationEntities,
      referencedEntities: relatedContent.referencedEntities,
      referencesByContentEntityId: relatedContent.referencesByContentEntityId,
    };
  }

  async loadSearchResultNotePresence(params: {
    results: ContentEntity[];
  }): Promise<SearchResultNotePresenceResult> {
    if (
      this.deps.services.auth == null ||
      typeof this.deps.services.auth.getCurrentUser !== "function"
    ) {
      return {};
    }

    const { auth } = this.deps.services;
    const storage = this.deps.storage.pageInteractions;
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen(function* () {
          const user = yield* Effect.tryPromise({
            try: () => auth.getCurrentUser(),
            catch: (error) => error,
          });
          if (!user || params.results.length === 0) return {};
          return yield* Effect.tryPromise({
            try: () =>
              storage.loadSearchResultNotePresence({
                results: params.results,
                user_id: user.uid,
              }),
            catch: (error) => error,
          });
        }),
        signal,
      ),
    );
  }

  async getNonPrivateContentEntitiesByIds(params: {
    ids: string[];
  }): Promise<ContentEntity[]> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user || params.ids.length === 0) {
      return [];
    }

    return this.deps.storage.pageInteractions.getNonPrivateContentEntitiesByIds(
      params.ids,
      {
        user_id: user.uid,
      },
    );
  }

  async loadSearchAnnotationRelatedEntities(params: {
    results: ContentEntity[];
  }): Promise<SearchRelatedEntitiesForResults> {
    const relatedContent = await this.enrichSearchResultsRelatedContent(params);

    return {
      extraEntities: relatedContent.extraEntities,
      referencesByContentEntityId: relatedContent.referencesByContentEntityId,
    };
  }

  private async isCoverageRankingEnabled(): Promise<boolean> {
    return (await this.deps.getExperimentalCoverageRankingEnabled?.()) === true;
  }

  /**
   * Runs content search in the requested mode, including lexical-only and
   * combined full-text and vector search.
   */
  searchContent(params: SearchBackgroundContentInput) {
    return this.withRpcReadSignal((signal) => this.runSearch(params, signal));
  }

  private async runSearch(
    params: SearchBackgroundContentInput,
    signal: AbortSignal,
  ): Promise<SearchContentRawOutput> {
    const resolvedParams = await withExperimentalCoverageRanking(params, () =>
      this.isCoverageRankingEnabled(),
    );
    const user = await this.deps.services.auth.getCurrentUser();
    if (isAnonymousDashboardStreamSearch(resolvedParams, user)) {
      return collectStreamedSearch({
        events: this.streamSearchContent(resolvedParams),
        params: resolvedParams,
      });
    }
    if (isDirectAuthenticatedLexicalSearch(resolvedParams, user)) {
      return collectStreamedSearch({
        events: this.streamSearchContent(resolvedParams),
        params: resolvedParams,
      });
    }

    const response = (await this.deps.services.cloudFunctions.callFunction(
      "search",
      buildSearchFunctionInput(params, resolvedParams),
      {
        signal,
        skipJwtCheck: params.demoSlug != null,
      },
    )) as SearchContentRawOutput;

    if (response.error) {
      if (
        params.enableRerank &&
        response.errorCode === "INSUFFICIENT_CREDITS"
      ) {
        return this.runSearch(
          { ...params, enableRerank: false, rerankWindow: undefined },
          signal,
        );
      }
      throw new Error(response.error);
    }

    return toSearchContentOutput(response, user?.uid);
  }

  streamSearchContent(
    params: SearchBackgroundContentInput,
  ): AsyncIterableIterator<SearchStreamEvent> {
    // The signal of this call comes from the receiver that the RPC transport
    // supplies, so this method reads it from its own `this`.
    return this.withRpcReadStream((signal) =>
      streamSearchContent({
        params,
        signal,
        services: this.deps.services,
        storage: this.deps.storage,
        isCoverageRankingEnabled: () => this.isCoverageRankingEnabled(),
      }),
    );
  }

  async warmUpSearch(): Promise<void> {
    if (
      this.signal.aborted ||
      typeof this.deps.services.cloudFunctions.warmUpFunction !== "function"
    ) {
      return;
    }
    if (this.warmUpSearchPromise) {
      return this.warmUpSearchPromise;
    }
    const run = (async () => {
      try {
        await this.deps.services.cloudFunctions.warmUpFunction?.(
          "stream-search",
          { warmUp: true, warmConnections: true },
          {
            signal: this.signal,
            timeoutMs: 5_000,
          },
        );
      } catch (error) {
        if (this.signal.aborted) {
          return;
        }
        this.deps.services.errorHandling.captureError(error, {
          errorClass: "yellow",
          context: "search:warm-up-failed",
        });
      }
    })();
    this.warmUpSearchPromise = run;
    try {
      await run;
    } finally {
      if (this.warmUpSearchPromise === run) {
        this.warmUpSearchPromise = null;
      }
    }
  }
}

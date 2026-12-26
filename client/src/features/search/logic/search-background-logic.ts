import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { createEmptySearchResultsRelatedContent } from "../utils/enrich-search-results-related-content";
import { submitNamedEntityFeedback } from "../utils/named-entity-feedback";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { CommonAppDependencies } from "@/features/core/live/setup/types";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import {
  DEFAULT_SEARCH_FILTERS,
  DEFAULT_SEARCH_LIMIT,
} from "@app/common/features/search/utils/search-constants";
import { SearchEntitiesFilters } from "@app/common/features/search/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { NamedEntityFilterCursor } from "@app/common/features/named-entities/types";
import type {
  SearchBackgroundContentInput,
  SearchBackgroundRemoteInterface,
  SearchRelatedEntitiesForResults,
  SearchRelatedAnnotationsForResults,
  SearchResultsRelatedContent,
  SearchResultNotePresenceResult,
} from "./types";
import { LogicWithRPC } from "../../core/utils/rpc/logic-with-rpc";
import type { SearchStreamEvent } from "@app/common/features/cloud-functions/services/types";
import { loadSearchResultsRelatedContent } from "../utils/load-search-results-related-content";
import { searchContent } from "../utils/search-content";
import { createSharedLinkRequests } from "../utils/shared-link-requests";
import { streamSearchContent } from "../utils/stream-search-content";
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
    return this.withRpcReadEffect((signal) =>
      this.viewRequests.getView(params, signal),
    );
  }
  joinView = this.viewRequests.joinView;
  listViews(_params: Input<"listViews">) {
    return this.withRpcReadEffect((signal) =>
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
    await this.executeTask("initializeAuth", () =>
      cacheRead(() => this.deps.services.auth.getCurrentUser()).pipe(
        Effect.map((user) => {
          if (!user) return;
          this.unsubscribeFromAuthState?.();
          this.unsubscribeFromAuthState = null;
          this.setState({ loadState: "success" });
        }),
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.deps.services.logger.error(
              "Failed to initialize search auth state",
              { error },
            );
            this.setState({ loadState: "error" });
          }),
        ),
      ),
    );
  }

  protected async onCleanup() {
    this.unsubscribeFromAuthState?.();
    this.unsubscribeFromAuthState = null;
  }

  getLatestEntities(params: {
    limit?: number;
    startAfterTime?: number;
    filters?: SearchEntitiesFilters;
    twitterBotDashboardTid?: string;
    demoSlug?: string;
  }): Promise<ContentEntity[]> {
    const twitterBotDashboardTid =
      params.twitterBotDashboardTid?.trim() || undefined;
    const demoSlug = params.demoSlug?.trim() || undefined;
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

    const search = this.searchContentEffect({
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

    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const user = yield* cacheRead(() =>
            this.deps.services.auth.getCurrentUser(),
          );
          if (!user && !twitterBotDashboardTid && !demoSlug) return [];
          return (yield* search).results;
        }),
        signal,
      ),
    );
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
    const storage = this.deps.storage.pageInteractions;
    const empty = createEmptySearchResultsRelatedContent();
    return this.readForUser(
      (user) =>
        params.results.length === 0
          ? Effect.succeed(empty)
          : loadSearchResultsRelatedContent({
              ...params,
              storage,
              userId: user.uid,
            }),
      empty,
    );
  }

  /**
   * Runs one read for the signed-in user and stops when the caller cancels
   * it. Without a user the result is `signedOut`.
   */
  private readForUser<Value>(
    read: (user: { uid: string }) => Effect.Effect<Value, unknown>,
    signedOut: Value,
  ): Promise<Value> {
    const { auth } = this.deps.services;
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen(function* () {
          const user = yield* cacheRead(() => auth.getCurrentUser());
          return user ? yield* read(user) : signedOut;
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
    const { cloudFunctions } = this.deps.services;
    return this.readForUser(
      () =>
        cacheRead((signal) =>
          cloudFunctions.callFunction(
            "search-named-entity-filter-options",
            {
              query: params.query,
              limit: params.limit,
              cursor: params.cursor,
            },
            { signal },
          ),
        ),
      { options: [], hasMore: false },
    );
  }

  async getWebDomainFilterOptions(params: {
    query?: string;
    limit?: number;
    offset?: number;
  }) {
    const { pageInteractions } = this.deps.storage;
    return this.readForUser(
      (user) =>
        cacheRead((signal) =>
          pageInteractions.getWebDomainFilterOptions({
            signal,
            user_id: user.uid,
            query: params.query,
            limit: params.limit,
            offset: params.offset,
          }),
        ),
      [],
    );
  }

  submitNamedEntityFeedback(
    params: Input<"submitNamedEntityFeedback">,
  ): Promise<void> {
    return runBoundaryEffect(submitNamedEntityFeedback(params, this.deps));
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

    const storage = this.deps.storage.pageInteractions;
    return this.readForUser<SearchResultNotePresenceResult>(
      (user) =>
        params.results.length === 0
          ? Effect.succeed({})
          : cacheRead(() =>
              storage.loadSearchResultNotePresence({
                results: params.results,
                user_id: user.uid,
              }),
            ),
      {},
    );
  }

  async getNonPrivateContentEntitiesByIds(params: {
    ids: string[];
  }): Promise<ContentEntity[]> {
    const { pageInteractions } = this.deps.storage;
    return this.readForUser<ContentEntity[]>(
      (user) =>
        params.ids.length === 0
          ? Effect.succeed([])
          : cacheRead(() =>
              pageInteractions.getNonPrivateContentEntitiesByIds(params.ids, {
                user_id: user.uid,
              }),
            ),
      [],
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
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.searchContentEffect(params), signal),
    );
  }

  private searchContentEffect(params: SearchBackgroundContentInput) {
    return searchContent(params, {
      services: this.deps.services,
      isCoverageRankingEnabled: () => this.isCoverageRankingEnabled(),
      streamSearchContent: (request) => this.streamSearchContent(request),
    });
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

  /** Calls during a warm-up share it. */
  async warmUpSearch(): Promise<void> {
    const { cloudFunctions, errorHandling } = this.deps.services;
    if (
      this.signal.aborted ||
      typeof cloudFunctions.warmUpFunction !== "function"
    ) {
      return;
    }
    const { signal } = this;
    this.warmUpSearchPromise ??= runBoundaryEffect(
      cacheRead(async () =>
        cloudFunctions.warmUpFunction?.(
          "stream-search",
          { warmUp: true, warmConnections: true },
          { signal, timeoutMs: 5_000 },
        ),
      ).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            errorHandling.captureError(error, {
              errorClass: "yellow",
              context: "search:warm-up-failed",
            });
          }),
        ),
        Effect.asVoid,
        Effect.ensuring(
          Effect.sync(() => {
            this.warmUpSearchPromise = null;
          }),
        ),
      ),
    );
    return this.warmUpSearchPromise;
  }
}

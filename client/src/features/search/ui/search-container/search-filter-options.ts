import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type {
  SearchFilterCommitStateUpdates,
  SearchFilterSearchMode,
} from "./search-logic-types";
import type {
  NamedEntityFilterOption,
  NamedEntityFilterCursor,
  NamedEntityFilterOptionsPage,
  NamedEntityFeedbackType,
} from "@app/common/features/named-entities/types";
import {
  NAMED_ENTITY_FILTER_SEARCH_DEBOUNCE_MS,
  NAMED_ENTITY_FILTER_SEARCH_MIN_LENGTH,
} from "./search-logic-constants";
import { Result } from "effect";
import { runSearchWrite } from "./run-search-write";

/** What the filter options read and change in the SearchLogic. */
export interface SearchFilterOptionsContext extends Pick<
  SearchLogicCore,
  | "deps"
  | "executeTask"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "plugins"
  | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    | "hasLoadedNamedEntityFilterOptions"
    | "hasStartedDomainFilterLoad"
    | "initialSearchSettled"
    | "latestNamedEntityFilterSearchRequestId"
    | "latestWebDomainFilterSearchRequestId"
    | "pendingNamedEntityFilterSearchTimeout"
    | "pendingWebDomainFilterSearchTimeout"
    | "userRequestedFilterDataEarly"
  >;
  readonly applySearchFilterUpdates: (
    updates: SearchFilterCommitStateUpdates,
    options?: {
      beforeSearch?: () => Promise<void>;
      resetSelectionView?: boolean;
      runSearch?: () => Promise<void>;
      searchMode?: SearchFilterSearchMode;
    },
  ) => Promise<void>;
}

/** Loads, searches and merges the named entity and web domain filter options. */
export function createSearchFilterOptions(ctx: SearchFilterOptionsContext) {
  /** The search scope changed since the named entity options last loaded. */
  let namedEntityFilterOptionsStale = false;

  const getSelectedNamedEntityFilterOptions = (): NamedEntityFilterOption[] => {
    if (ctx.getState().selectedNamedEntityIds.length === 0) {
      return [];
    }

    const selectedIds = new Set(ctx.getState().selectedNamedEntityIds);
    return ctx
      .getState()
      .namedEntityFilterOptions.filter((option) => selectedIds.has(option.id));
  };

  const mergeSelectedNamedEntityFilterOptions = (
    options: NamedEntityFilterOption[],
  ): NamedEntityFilterOption[] => {
    const optionMap = new Map(
      options.map((option) => [option.id, option] as const),
    );
    for (const selectedOption of getSelectedNamedEntityFilterOptions()) {
      if (!optionMap.has(selectedOption.id)) {
        optionMap.set(selectedOption.id, selectedOption);
      }
    }
    return [...optionMap.values()];
  };

  /**
   * Marks the named entity options stale and loads them only if their
   * filter section is visible; otherwise they load when it opens.
   */
  const requestNamedEntityFilterOptions = (): void => {
    namedEntityFilterOptionsStale = true;
    loadNamedEntityFilterOptionsWhenVisible();
  };

  const loadNamedEntityFilterOptionsWhenVisible = (): void => {
    const { collapsedGroups, collapsedSections } =
      ctx.plugins.filterFolding.state;
    const isFiltersOpen =
      ctx.getInputs().controlledFilterSidebarState?.isOpen ??
      ctx.getState().isFiltersOpen;
    if (
      !namedEntityFilterOptionsStale ||
      (!ctx.runtime.initialSearchSettled &&
        !ctx.runtime.userRequestedFilterDataEarly) ||
      !isFiltersOpen ||
      collapsedGroups.filters ||
      collapsedSections.namedEntities
    ) {
      return;
    }
    namedEntityFilterOptionsStale = false;
    void loadNamedEntityFilterOptions({ query: "" });
  };

  const loadNamedEntityFilterOptions = async (params: {
    query: string;
    cursor?: NamedEntityFilterCursor;
    append?: boolean;
  }): Promise<void> => {
    const signal = ctx.getSignal();
    if (signal.aborted || ctx.getInputs().sharedSearchScope) {
      return;
    }
    const getNamedEntityFilterOptions =
      ctx.deps.bgModules.search.getNamedEntityFilterOptions;
    if (typeof getNamedEntityFilterOptions !== "function") {
      return;
    }

    const requestId = ++ctx.runtime.latestNamedEntityFilterSearchRequestId;
    let page: NamedEntityFilterOptionsPage;
    try {
      page = await getNamedEntityFilterOptions({
        query: params.query,
        limit: 50,
        cursor: params.cursor,
      });
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "search-named-entity-filter-options-load-failed",
          errorClass: "yellow",
        },
      });
      if (requestId !== ctx.runtime.latestNamedEntityFilterSearchRequestId) {
        return;
      }
      if (params.append) {
        throw error;
      }
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message: "Could not load named entities",
      });
      return;
    }
    if (
      signal.aborted ||
      requestId !== ctx.runtime.latestNamedEntityFilterSearchRequestId
    ) {
      return;
    }
    ctx.runtime.hasLoadedNamedEntityFilterOptions = true;

    const nextOptions = params.append
      ? mergeNamedEntityFilterOptions([
          ...ctx.getState().namedEntityFilterOptions,
          ...page.options,
        ])
      : mergeSelectedNamedEntityFilterOptions(page.options);

    ctx.setState({
      namedEntityFilterOptions: nextOptions,
      namedEntityFilterHasMore: page.hasMore,
      namedEntityFilterCursor: page.nextCursor,
    });
  };

  const mergeNamedEntityFilterOptions = (
    options: NamedEntityFilterOption[],
  ): NamedEntityFilterOption[] => {
    return [...new Map(options.map((option) => [option.id, option])).values()];
  };

  const scheduleNamedEntityFilterSearch = (query: string): void => {
    if (ctx.runtime.pendingNamedEntityFilterSearchTimeout != null) {
      clearTimeout(ctx.runtime.pendingNamedEntityFilterSearchTimeout);
    }

    ctx.runtime.pendingNamedEntityFilterSearchTimeout = setTimeout(() => {
      ctx.runtime.pendingNamedEntityFilterSearchTimeout = null;
      void loadNamedEntityFilterOptions({ query });
    }, NAMED_ENTITY_FILTER_SEARCH_DEBOUNCE_MS);
  };

  const loadWebDomainFilterOptions = async (
    query: string,
    append = false,
  ): Promise<void> => {
    const signal = ctx.getSignal();
    if (signal.aborted || ctx.getInputs().sharedSearchScope) {
      return;
    }
    ctx.runtime.hasStartedDomainFilterLoad = true;
    const requestId = ++ctx.runtime.latestWebDomainFilterSearchRequestId;
    const offset = append ? ctx.getState().domainFilterOptions.length : 0;
    const pageSize = 50;
    ctx.setState({
      domainFiltersLoadState: "running",
      domainFiltersLoadError: null,
    });
    let options: string[];
    try {
      options = await ctx.deps.bgModules.search.getWebDomainFilterOptions({
        query,
        limit: pageSize + 1,
        offset,
      });
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "search-domain-filter-options-load-failed",
          errorClass: "yellow",
        },
      });
      if (requestId === ctx.runtime.latestWebDomainFilterSearchRequestId) {
        ctx.setState({
          domainFiltersLoadState: "error",
          domainFiltersLoadError: "Could not load domains",
        });
        ctx.getInputs().events.emitDetached({
          type: "showError",
          errorCategory: "red",
          message: "Could not load domains",
        });
      }
      return;
    }
    if (
      signal.aborted ||
      requestId !== ctx.runtime.latestWebDomainFilterSearchRequestId
    ) {
      return;
    }
    ctx.setState({
      domainFilterOptions: append
        ? [...ctx.getState().domainFilterOptions, ...options.slice(0, pageSize)]
        : options.slice(0, pageSize),
      domainFilterHasMore: options.length > pageSize,
      domainFiltersLoadState: "success",
    });
  };

  const loadMoreDomainFilters = async (): Promise<void> => {
    if (
      !ctx.getState().domainFilterHasMore ||
      ctx.getState().domainFiltersLoadState === "running" ||
      ctx.getState().domainFiltersLoadState === "pristine"
    ) {
      return;
    }
    await loadWebDomainFilterOptions(
      ctx.getState().domainFilterQuery.trim(),
      true,
    );
  };

  const setDomainFilterQuery = (query: string) => {
    ctx.runtime.hasStartedDomainFilterLoad = true;
    ctx.runtime.latestWebDomainFilterSearchRequestId += 1;
    const normalizedQuery = query.trim().toLowerCase();
    ctx.setState({
      domainFilterQuery: query,
      domainFilterHasMore: false,
      domainFiltersLoadState: "running",
      domainFiltersLoadError: null,
      domainFilterOptions: ctx
        .getState()
        .domainFilterOptions.filter((domain) =>
          domain.includes(normalizedQuery),
        ),
    });
    if (ctx.runtime.pendingWebDomainFilterSearchTimeout != null) {
      clearTimeout(ctx.runtime.pendingWebDomainFilterSearchTimeout);
    }
    ctx.runtime.pendingWebDomainFilterSearchTimeout = setTimeout(() => {
      ctx.runtime.pendingWebDomainFilterSearchTimeout = null;
      void loadWebDomainFilterOptions(query.trim());
    }, 200);
  };

  const toggleDomainFilter = async (domain: string) => {
    await ctx.applySearchFilterUpdates({
      selectedDomains: ctx.getState().selectedDomains.includes(domain)
        ? ctx
            .getState()
            .selectedDomains.filter((selected) => selected !== domain)
        : [...ctx.getState().selectedDomains, domain],
    });
  };

  const setNamedEntityFilterQuery = (query: string) => {
    ctx.runtime.userRequestedFilterDataEarly = true;
    namedEntityFilterOptionsStale = false;
    ctx.runtime.latestNamedEntityFilterSearchRequestId += 1;
    ctx.setState({
      namedEntityFilterQuery: query,
      loadMoreNamedEntityFiltersError: null,
    });

    const trimmedQuery = query.trim();
    if (trimmedQuery.length < NAMED_ENTITY_FILTER_SEARCH_MIN_LENGTH) {
      if (ctx.runtime.pendingNamedEntityFilterSearchTimeout != null) {
        clearTimeout(ctx.runtime.pendingNamedEntityFilterSearchTimeout);
        ctx.runtime.pendingNamedEntityFilterSearchTimeout = null;
      }
      ctx.setState({
        namedEntityFilterOptions: getSelectedNamedEntityFilterOptions(),
        namedEntityFilterHasMore: false,
        namedEntityFilterCursor: undefined,
      });
      if (trimmedQuery.length === 0) {
        void loadNamedEntityFilterOptions({ query: "" });
      }
      return;
    }

    scheduleNamedEntityFilterSearch(trimmedQuery);
  };

  const toggleNamedEntityId = async (namedEntityId: string) => {
    const selectedNamedEntityIds = [...ctx.getState().selectedNamedEntityIds];
    const index = selectedNamedEntityIds.indexOf(namedEntityId);
    if (index === -1) {
      selectedNamedEntityIds.push(namedEntityId);
    } else {
      selectedNamedEntityIds.splice(index, 1);
    }
    await ctx.applySearchFilterUpdates({ selectedNamedEntityIds });
  };

  const loadMoreNamedEntityFilters = async (): Promise<void> => {
    if (
      !ctx.getState().namedEntityFilterHasMore ||
      !ctx.getState().namedEntityFilterCursor ||
      ctx.getState().loadMoreNamedEntityFiltersState === "running"
    ) {
      return;
    }

    await ctx.executeTask("loadMoreNamedEntityFilters", () =>
      loadNamedEntityFilterOptions({
        query: ctx.getState().namedEntityFilterQuery.trim(),
        cursor: ctx.getState().namedEntityFilterCursor,
        append: true,
      }),
    );
  };

  const submitNamedEntityFeedback = async (params: {
    contentEntityId: string;
    namedEntityId: string;
    feedbackType: NamedEntityFeedbackType;
    details?: string;
  }) => {
    const signal = ctx.getSignal();
    const sent = await runSearchWrite({
      deps: ctx.deps,
      context: "search:submit-named-entity-feedback-failed",
      message: "Could not send your feedback.",
      // The open feedback form shows the failure and keeps the text.
      isShownInline: () => !signal.aborted,
      write: () => ctx.deps.bgModules.search.submitNamedEntityFeedback(params),
    });
    if (Result.isFailure(sent)) throw sent.failure;
  };

  return {
    requestNamedEntityFilterOptions,
    loadNamedEntityFilterOptionsWhenVisible,
    loadWebDomainFilterOptions,
    loadMoreDomainFilters,
    setDomainFilterQuery,
    toggleDomainFilter,
    setNamedEntityFilterQuery,
    toggleNamedEntityId,
    loadMoreNamedEntityFilters,
    submitNamedEntityFeedback,
  };
}

export type SearchFilterOptions = ReturnType<typeof createSearchFilterOptions>;

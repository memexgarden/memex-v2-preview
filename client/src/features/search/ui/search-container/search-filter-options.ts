import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type {
  SearchFilterCommitStateUpdates,
  SearchFilterSearchMode,
} from "./search-logic-types";
import type {
  NamedEntityFilterOption,
  NamedEntityFeedbackType,
} from "@app/common/features/named-entities/types";
import {
  NAMED_ENTITY_FILTER_SEARCH_DEBOUNCE_MS,
  NAMED_ENTITY_FILTER_SEARCH_MIN_LENGTH,
} from "./search-logic-constants";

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

const DOMAIN_FILTER_PAGE_SIZE = 50;
const DOMAIN_FILTER_SEARCH_DEBOUNCE_MS = 200;

/** Loads, searches and merges the named entity and web domain filter options. */
export function createSearchFilterOptions(ctx: SearchFilterOptionsContext) {
  /** The search scope changed since the named entity options last loaded. */
  let namedEntityFilterOptionsStale = false;
  // Each filter has its own request, so one filter never cancels the other.
  const namedEntityRequest = new LatestRequest(ctx.getSignal);
  const domainRequest = new LatestRequest(ctx.getSignal);
  let pendingNamedEntitySearch: ReturnType<typeof setTimeout> | undefined;
  let pendingDomainSearch: ReturnType<typeof setTimeout> | undefined;

  const cancelNamedEntityRead = (): void => {
    clearTimeout(pendingNamedEntitySearch);
    namedEntityRequest.cancel();
  };

  const cancelDomainRead = (): void => {
    clearTimeout(pendingDomainSearch);
    domainRequest.cancel();
  };

  const cancelFilterOptionReads = (): void => {
    cancelNamedEntityRead();
    cancelDomainRead();
  };

  /**
   * Reads one page of options and applies it. It fails only while the read is
   * the newest of its filter: a superseded read applies and reports nothing.
   */
  const readFilterOptions = <Page>({
    name,
    signal,
    read,
    apply,
    onFailure,
  }: {
    name: string;
    signal: AbortSignal;
    read: () => Promise<Page>;
    apply: (page: Page) => void;
    onFailure: () => void;
  }): Effect.Effect<void, unknown> =>
    Effect.tryPromise({ try: read, catch: (error) => error }).pipe(
      Effect.flatMap((page) =>
        signal.aborted
          ? Effect.interrupt
          : Effect.try({ try: () => apply(page), catch: (error) => error }),
      ),
      Effect.catch((error) => {
        if (signal.aborted) {
          return Effect.interrupt;
        }
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context: `${name}-load-failed`, errorClass: "yellow" },
        });
        onFailure();
        return Effect.fail(error);
      }),
    );

  /** Runs a load that has no task state. The load shows its own failure. */
  const runLoad = async (
    name: string,
    load: Effect.Effect<void, unknown>,
  ): Promise<void> => {
    await runTask({
      name,
      task: () => load,
      deps: ctx.deps,
      signal: ctx.getSignal(),
    });
  };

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
    // One character shows only the selected options until the text is longer.
    if (!isNamedEntityQueryTooShort()) {
      void loadNamedEntityFilterOptions();
    }
  };

  const getNamedEntityQuery = (): string =>
    ctx.getState().namedEntityFilterQuery.trim();

  const isNamedEntityQueryTooShort = (): boolean => {
    const { length } = getNamedEntityQuery();
    return length > 0 && length < NAMED_ENTITY_FILTER_SEARCH_MIN_LENGTH;
  };

  /** Reads the options for the text that the filter shows. */
  const readNamedEntityFilterOptions = ({ append = false } = {}): Effect.Effect<
    void,
    unknown
  > =>
    Effect.suspend(() => {
      const { search } = ctx.deps.bgModules;
      if (
        ctx.getSignal().aborted ||
        ctx.getInputs().sharedSearchScope ||
        typeof search.getNamedEntityFilterOptions !== "function"
      ) {
        return Effect.void;
      }

      cancelNamedEntityRead();
      const signal = namedEntityRequest.start();
      const cursor = append
        ? ctx.getState().namedEntityFilterCursor
        : undefined;
      return readFilterOptions({
        name: "search-named-entity-filter-options",
        signal,
        read: () =>
          search.getNamedEntityFilterOptions(
            { query: getNamedEntityQuery(), limit: 50, cursor },
            { signal },
          ),
        apply: (page) => {
          ctx.runtime.hasLoadedNamedEntityFilterOptions = true;
          ctx.setState({
            namedEntityFilterOptions: append
              ? mergeNamedEntityFilterOptions([
                  ...ctx.getState().namedEntityFilterOptions,
                  ...page.options,
                ])
              : mergeSelectedNamedEntityFilterOptions(page.options),
            namedEntityFilterHasMore: page.hasMore,
            namedEntityFilterCursor: page.nextCursor,
          });
        },
        onFailure: () => {
          // The task state shows the failure of a next page.
          if (append) return;
          ctx.getInputs().events.emitDetached({
            type: "showError",
            errorCategory: "yellow",
            message: "Could not load named entities",
          });
        },
      });
    });

  const loadNamedEntityFilterOptions = (): Promise<void> =>
    runLoad(
      "search-named-entity-filter-options",
      readNamedEntityFilterOptions(),
    );

  const mergeNamedEntityFilterOptions = (
    options: NamedEntityFilterOption[],
  ): NamedEntityFilterOption[] => {
    return [...new Map(options.map((option) => [option.id, option])).values()];
  };

  /** Loads the domains for the text that the filter shows. */
  const loadWebDomainFilterOptions = ({ append = false } = {}): Promise<void> =>
    runLoad(
      "search-domain-filter-options",
      Effect.suspend(() => {
        if (ctx.getSignal().aborted || ctx.getInputs().sharedSearchScope) {
          return Effect.void;
        }
        ctx.runtime.hasStartedDomainFilterLoad = true;
        cancelDomainRead();
        const signal = domainRequest.start();
        const { domainFilterOptions, domainFilterQuery } = ctx.getState();
        ctx.setState({
          domainFiltersLoadState: "running",
          domainFiltersLoadError: null,
        });
        return readFilterOptions({
          name: "search-domain-filter-options",
          signal,
          read: () =>
            ctx.deps.bgModules.search.getWebDomainFilterOptions(
              {
                query: domainFilterQuery.trim(),
                limit: DOMAIN_FILTER_PAGE_SIZE + 1,
                offset: append ? domainFilterOptions.length : 0,
              },
              { signal },
            ),
          apply: (options) => {
            const page = options.slice(0, DOMAIN_FILTER_PAGE_SIZE);
            ctx.setState({
              domainFilterOptions: append
                ? [...ctx.getState().domainFilterOptions, ...page]
                : page,
              domainFilterHasMore: options.length > DOMAIN_FILTER_PAGE_SIZE,
              domainFiltersLoadState: "success",
            });
          },
          onFailure: () => {
            ctx.setState({
              domainFiltersLoadState: "error",
              domainFiltersLoadError: "Could not load domains",
            });
            ctx.getInputs().events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Could not load domains",
            });
          },
        });
      }),
    );

  const loadMoreDomainFilters = async (): Promise<void> => {
    if (
      !ctx.getState().domainFilterHasMore ||
      ctx.getState().domainFiltersLoadState === "running" ||
      ctx.getState().domainFiltersLoadState === "pristine"
    ) {
      return;
    }
    await loadWebDomainFilterOptions({ append: true });
  };

  const setDomainFilterQuery = (query: string) => {
    ctx.runtime.hasStartedDomainFilterLoad = true;
    cancelDomainRead();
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
    pendingDomainSearch = setTimeout(
      () => void loadWebDomainFilterOptions(),
      DOMAIN_FILTER_SEARCH_DEBOUNCE_MS,
    );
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
    cancelNamedEntityRead();
    // The cursor belongs to the previous text.
    ctx.setState({
      namedEntityFilterQuery: query,
      namedEntityFilterHasMore: false,
      namedEntityFilterCursor: undefined,
      loadMoreNamedEntityFiltersState: "pristine",
      loadMoreNamedEntityFiltersError: null,
    });

    if (getNamedEntityQuery().length >= NAMED_ENTITY_FILTER_SEARCH_MIN_LENGTH) {
      pendingNamedEntitySearch = setTimeout(
        () => void loadNamedEntityFilterOptions(),
        NAMED_ENTITY_FILTER_SEARCH_DEBOUNCE_MS,
      );
      return;
    }
    ctx.setState({
      namedEntityFilterOptions: getSelectedNamedEntityFilterOptions(),
    });
    if (!isNamedEntityQueryTooShort()) {
      void loadNamedEntityFilterOptions();
    }
  };

  /** Drops the options of the previous account and loads those of the new one. */
  const reloadFilterOptionsForAccount = (): void => {
    cancelFilterOptionReads();
    ctx.setState({
      namedEntityFilterOptions: [],
      namedEntityFilterHasMore: false,
      namedEntityFilterCursor: undefined,
      loadMoreNamedEntityFiltersState: "pristine",
      loadMoreNamedEntityFiltersError: null,
      domainFilterOptions: [],
      domainFilterHasMore: false,
    });
    requestNamedEntityFilterOptions();
    if (ctx.runtime.hasStartedDomainFilterLoad) {
      void loadWebDomainFilterOptions();
    }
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
      readNamedEntityFilterOptions({ append: true }),
    );
  };

  const submitNamedEntityFeedback = async (params: {
    contentEntityId: string;
    namedEntityId: string;
    feedbackType: NamedEntityFeedbackType;
    details?: string;
  }) => {
    await ctx.deps.bgModules.search.submitNamedEntityFeedback(params);
  };

  return {
    cancelFilterOptionReads,
    reloadFilterOptionsForAccount,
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

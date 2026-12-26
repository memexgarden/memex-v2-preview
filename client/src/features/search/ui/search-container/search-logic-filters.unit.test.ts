// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES } from "./filter-scope-expression";
import type {
  SearchContentMeta,
  SearchStreamEvent,
} from "@app/common/features/cloud-functions/services/types";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import youtubeVideoFixture from "@/features/testing/fixtures/content-types/youtube-video.json";
import mzhVideoFixture from "@/features/testing/fixtures/content-types/youtube-video-mzhIr7BfpI0.json";
import steveJobsVideoFixture from "@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { SearchResultEntity } from "../../types";
import { SearchLogic } from "./logic";
import type { SearchLogicProps } from "./search-logic-types";

type YoutubeFixture = {
  url: string;
  videoId: string;
  videoInfo: {
    title: string;
    description: string;
    channel_id: string;
    channel_title: string;
  };
};

const toEntity = (fixture: YoutubeFixture): SearchResultEntity => ({
  id: mapSharedContentIdDeterministicSync({
    type: "youtube",
    externalId: fixture.videoId,
  }),
  type: "youtube",
  external_id: fixture.videoId,
  url: fixture.url,
  title: fixture.videoInfo.title,
  description: fixture.videoInfo.description,
  channel_id: fixture.videoInfo.channel_id,
  channel_title: fixture.videoInfo.channel_title,
  published_at: 0,
  created_at: 0,
  updated_at: 0,
});

const fixtures: YoutubeFixture[] = [
  youtubeVideoFixture,
  steveJobsVideoFixture,
  mzhVideoFixture,
];

/** Search results built from captured YouTube fixtures. */
const fixtureResults: SearchResultEntity[] = fixtures.map(toEntity);

/** Titles of the fixture results, used as queries. */
const fixtureTitles = fixtures.map((fixture) => fixture.videoInfo.title);

type BackgroundCall = {
  module: string;
  method: string;
  args: unknown[];
};

/** Answers of the fake background modules that the tests read. */
const DEFAULT_ANSWERS: Record<string, unknown> = {
  "search.listSharedSearchLinks": { links: [] },
  "search.listVisitedSharedSearchLinks": [],
  "search.loadSearchResultNotePresence": {},
  "searchPersistence.getGridMaxColumnCount": null,
  "searchPersistence.getSelectedContentIds": [],
  "searchPersistence.getPendingMobileSharePayload": null,
  "settings.getLocalSetting": null,
  "chatgptComposer.hasHostConnection": false,
  "dashboard.getPersistedValue": null,
  "pageInteractions.listFailedUrlInboxEntries": [],
  "search.getWebDomainFilterOptions": [],
  "search.getNamedEntityFilterOptions": { options: [], hasMore: false },
};

/** Methods of the fake background modules that SearchLogic calls. */
const BACKGROUND_METHODS: Record<string, string[]> = {
  search: [
    "warmUpSearch",
    "searchContent",
    "listSharedSearchLinks",
    "listVisitedSharedSearchLinks",
    "createSharedSearchScope",
    "deleteSharedSearchLink",
    "deleteVisitedSharedSearchLink",
    "updateSharedSearchLinkMetadata",
    "updateVisitedSharedSearchLinkAlias",
    "loadSearchResultNotePresence",
    "enrichSearchResultsRelatedContent",
    "getNamedEntityFilterOptions",
    "getWebDomainFilterOptions",
    "submitNamedEntityFeedback",
    "executeSharedSearch",
  ],
  searchPersistence: [
    "getGridMaxColumnCount",
    "setGridMaxColumnCount",
    "getSelectedContentIds",
    "setSelectedContentIds",
    "getPendingMobileSharePayload",
    "removePendingMobileSharePayload",
  ],
  searchPerformance: ["recordSearchPerformanceEvent"],
  settings: ["getLocalSetting", "setLocalSetting"],
  chatgptComposer: ["hasHostConnection", "addReference"],
  dashboard: [
    "getPersistedValue",
    "setPersistedValue",
    "persistBootSearchParams",
    "persistStateCachePatch",
  ],
  pageInteractions: [
    "listFailedUrlInboxEntries",
    "deleteFailedUrlInboxEntry",
    "deleteFailedUrlInboxEntryByNormalizedUrl",
    "discardQueuedPageSaves",
    "retryFailedUrlInboxEntry",
    "getContentEntities",
    "getTagEntities",
    "deletePage",
    "saveContentEntityToUserLibrary",
    "openPageWithSidebar",
  ],
};

type SearchPage = {
  results: SearchResultEntity[];
  hasMore?: boolean;
  nextOffset?: number;
  /** The meta of a `complete` event after the results, when given. */
  complete?: Partial<SearchContentMeta>;
};

/**
 * Builds a SearchLogic with fake background modules. Each search returns the
 * next queued page, or an empty page.
 */
async function createSearchLogicHarness(options?: {
  inputs?: Partial<SearchLogicProps>;
  answers?: Record<string, unknown>;
  pages?: SearchPage[];
}) {
  const calls: BackgroundCall[] = [];
  const searchCalls: Record<string, unknown>[] = [];
  const pages = [...(options?.pages ?? [])];
  const answers = { ...DEFAULT_ANSWERS, ...options?.answers };
  const errors: ErrorHandlingBackgroundEvent[] = [];
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorEvents.listen((event) => {
    errors.push(event);
  });

  const runtimeConfig = createAppRuntimeConfig();
  const webExtAPIs = setupMockChrome({
    tabId: 1,
    baseUrl: runtimeConfig.publicOrigin,
  });
  const rpcTransport = new DirectRpcTransport();
  const fakeModule = (module: string) =>
    Object.fromEntries(
      BACKGROUND_METHODS[module].map((method) => [
        method,
        async (...args: unknown[]) => {
          calls.push({ module, method, args });
          return answers[`${module}.${method}`];
        },
      ]),
    );
  createRpcServer(rpcTransport, {
    ...Object.fromEntries(
      Object.keys(BACKGROUND_METHODS).map((module) => [
        module,
        {
          events: new EventEmitter<unknown>(),
          remoteInterface: fakeModule(module),
        },
      ]),
    ),
    errorHandling: { events: errorEvents, remoteInterface: {} },
  });
  const rpcBgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const streamSearchContent = (params: Record<string, unknown>) => {
    searchCalls.push(params);
    const page = pages.shift() ?? { results: [] };
    const offset = typeof params.offset === "number" ? params.offset : 0;
    return (async function* (): AsyncGenerator<SearchStreamEvent> {
      yield {
        type: "results",
        results: page.results,
        meta: {
          offset,
          limit: 20,
          returnedCount: page.results.length,
          hasMore: page.hasMore ?? false,
          nextOffset: page.nextOffset,
        },
      };
      if (page.complete) {
        yield {
          type: "complete",
          meta: {
            offset,
            limit: 20,
            returnedCount: page.results.length,
            rerankApplied: false,
            usageMicrosCharged: 0,
            ...page.complete,
          },
        };
      }
    })();
  };
  const search = new Proxy(rpcBgModules.search, {
    get(target, property, receiver) {
      if (property === "streamSearchContent") {
        return streamSearchContent;
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const bgModules: BackgroundModuleRemoteInterfaces = new Proxy(rpcBgModules, {
    get(target, property, receiver) {
      if (property === "search") {
        return search;
      }
      return Reflect.get(target, property, receiver);
    },
  });

  const logger = new MemoryLoggerService();
  const services = {
    ...setupContentScriptTestServices({
      webExtAPIs,
      window,
      document,
      runtimeConfig,
      bgModules,
    }),
    logger,
  };
  const globalLogic = new OptionsScriptGlobalUILogic({
    services,
    bgModules,
    rpcTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    initialInputs: {
      closeTab: () => {},
      disableSystemThemeDetection: true,
      skipStoredThemePreferenceRead: true,
    },
  });
  const logic = new SearchLogic({
    services,
    bgModules,
    globalLogic,
    initialInputs: {
      globalState: globalLogic.state,
      events: globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      displayContext: "dashboard",
      ...options?.inputs,
    },
  });

  // The background modules stay registered: telemetry timers of the Logic
  // can still send after cleanup.
  const dispose = async () => {
    await logic.cleanup();
  };

  /** Waits for timers and pending background answers. */
  const settle = async (ms = 20) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  };

  return {
    logic,
    calls,
    searchCalls,
    pages,
    errors,
    dispose,
    settle,
    callsTo: (module: string, method: string) =>
      calls.filter((call) => call.module === module && call.method === method),
  };
}

const query = fixtureTitles[0];

async function start(inputs?: Partial<SearchLogicProps>) {
  const harness = await createSearchLogicHarness({
    inputs,
    pages: [{ results: fixtureResults }],
  });
  onTestFinished(harness.dispose);
  await harness.logic.initialize();
  await harness.settle();
  return harness;
}

describe("SearchLogic initial state", () => {
  it("starts the dashboard with its default exclusions and the initial query", async () => {
    const { logic, searchCalls } = await start({ initialQuery: query });

    expect(logic.state.query).toBe(query);
    expect(logic.state.excludedContentTypes).toEqual([
      ...DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES,
    ]);
    expect(searchCalls[0]).toMatchObject({ query });
  });

  it("starts other surfaces without exclusions", async () => {
    const harness = await createSearchLogicHarness({
      inputs: { displayContext: "overlay-select" },
    });
    onTestFinished(harness.dispose);

    expect(harness.logic.state.excludedContentTypes).toEqual([]);
  });

  it("locks the filters that a shared search defines", async () => {
    const harness = await createSearchLogicHarness({
      inputs: {
        sharedSearchScope: {
          resourceType: "search_scope",
          sharedResourceId: fixtureResults[0].id,
          ownerUserId: fixtureResults[1].id,
          accessMode: "public",
          definition: { query, contentTypes: ["youtube"], sortBy: "date-asc" },
          tagEntities: [],
        },
      },
    });
    onTestFinished(harness.dispose);

    expect(harness.logic.state.query).toBe(query);
    expect(harness.logic.state.isSharedQueryLocked).toBe(true);
    expect(harness.logic.state.isSharedSortLocked).toBe(true);
    expect(harness.logic.state.isSharedTagsLocked).toBe(false);
    expect(harness.logic.state.contentTypes).toEqual(["youtube"]);
  });
});

describe("SearchLogic filters", () => {
  it("runs a new search when a content type filter changes", async () => {
    const { logic, searchCalls, settle } = await start();

    await logic.toggleContentType("youtube");
    await settle();

    expect(logic.state.contentTypes).toEqual(["youtube"]);
    expect(searchCalls.length).toBeGreaterThan(1);
    logic.toggleContentType("youtube");
    await settle();
    expect(logic.state.contentTypes).toEqual([]);
    expect(logic.state.excludedContentTypes).toContain("youtube");
  });

  it("sorts by date and resets the filters", async () => {
    const { logic, searchCalls, settle } = await start();

    await logic.setSortBy("date-asc");
    await settle();
    expect(logic.state.sortBy).toBe("date-asc");
    expect(searchCalls.at(-1)).toMatchObject({ sortBy: "date-asc" });

    await logic.resetSearchFilters();
    await settle();
    expect(logic.state.sortBy).toBeUndefined();
  });

  it("rejects a start date after the end date", async () => {
    const { logic, settle } = await start();
    const end = fixtureResults[0].created_at + 1_000;

    await logic.setEndDate(end);
    await settle(1_100);
    await logic.setStartDate(end + 1);

    expect(logic.state.startDate).toBe(end + 1);
    expect(logic.state.viewTimeRangeErrorMessage).toBe(
      "From must be before Until.",
    );
  });

  it("opens and closes the filter sidebar and reports it", async () => {
    const onFiltersToggle = vi.fn();
    const { logic } = await start({ onFiltersToggle });
    const wasOpen = logic.state.isFiltersOpen;

    logic.toggleFilters();

    expect(logic.state.isFiltersOpen).toBe(!wasOpen);
    expect(onFiltersToggle).toHaveBeenCalledWith(!wasOpen);
  });
});

describe("SearchLogic surface state", () => {
  it("opens the share modal and loads the shared links", async () => {
    const { logic, settle, callsTo } = await start();

    logic.openShareModal();
    await settle();
    expect(logic.state.isShareModalOpen).toBe(true);
    expect(callsTo("search", "listSharedSearchLinks")).toHaveLength(1);
    expect(logic.state.sharedLinksLoadState).toBe("success");

    expect(logic.state.sharedLinks).toEqual([]);
    logic.setShareTitle(query);
    expect(logic.state.shareTitle).toBe(query);
    logic.closeShareModal();
    expect(logic.state.isShareModalOpen).toBe(false);
  });

  it("puts the loaded shared links into the state", async () => {
    const links = [{ id: "link-1", title: query }];
    const harness = await createSearchLogicHarness({
      answers: { "search.listSharedSearchLinks": { links } },
    });
    onTestFinished(harness.dispose);
    await harness.logic.initialize();

    harness.logic.openShareModal();
    await harness.settle();

    expect(harness.logic.state.sharedLinks).toEqual(links);
  });

  it("switches the result view and stores the grid column limit", async () => {
    const onViewModeChange = vi.fn();
    const { logic, settle, callsTo } = await start({ onViewModeChange });

    logic.setViewMode("list");
    logic.setGridMaxColumnCount(3);
    await settle();

    expect(logic.state.viewMode).toBe("grid");
    expect(logic.state.gridMaxColumnCount).toBe(3);
    expect(callsTo("searchPersistence", "setGridMaxColumnCount")).toEqual([
      {
        module: "searchPersistence",
        method: "setGridMaxColumnCount",
        args: [3],
      },
    ]);
    expect(onViewModeChange).toHaveBeenLastCalledWith("grid");
  });

  it("expands and collapses the mobile search", async () => {
    const { logic } = await start();

    logic.openDashboardMobileSearch();
    expect(logic.state.dashboardMobileSearchState).toBe("expanded");
    logic.collapseDashboardMobileSearch();
    expect(logic.state.dashboardMobileSearchState).toBe("collapsed");
  });

  it("shows and hides the notes of a result and reports the notes view", async () => {
    const onNotesViewStateChange = vi.fn();
    const { logic } = await start({ onNotesViewStateChange });
    const id = fixtureResults[1].id;

    logic.showNotes(id);
    expect(logic.state.notesContentViewId).toBe(id);
    expect(onNotesViewStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ contentEntityId: id }),
    );

    logic.hideNotes();
    expect(logic.state.notesContentViewId).toBeUndefined();
    expect(onNotesViewStateChange).toHaveBeenLastCalledWith(null);
  });
});

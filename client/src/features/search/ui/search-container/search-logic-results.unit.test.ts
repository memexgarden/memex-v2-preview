// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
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
import { buildTestUser } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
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
    globalLogic,
    events: globalLogic.events,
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

const ids = fixtureResults.map((result) => result.id);

async function startDashboard(pages: SearchPage[]) {
  const harness = await createSearchLogicHarness({ pages });
  onTestFinished(harness.dispose);
  await harness.logic.initialize();
  await harness.settle();
  return harness;
}

describe("SearchLogic results", () => {
  it("runs the first dashboard search and shows its results", async () => {
    const { logic, globalLogic, searchCalls, errors, callsTo } =
      await startDashboard([
        { results: fixtureResults, hasMore: true, nextOffset: 3 },
      ]);

    expect(searchCalls).toHaveLength(1);
    expect(searchCalls[0]).toMatchObject({ offset: 0, searchMode: "lexical" });
    expect(logic.state.loadState).toBe("success");
    expect(logic.state.filteredResults.map((result) => result.id)).toEqual(ids);
    expect(logic.state.canLoadMore).toBe(true);
    expect(logic.getAllResults().map((result) => result.id)).toEqual(ids);
    expect(callsTo("search", "loadSearchResultNotePresence")).toHaveLength(1);
    // The list of failed saves waits for the user.
    const listReads = () =>
      callsTo("pageInteractions", "listFailedUrlInboxEntries");
    expect(listReads()).toHaveLength(0);
    globalLogic.acceptAuthenticatedUser(buildTestUser());
    await expect.poll(listReads).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it("loads the next page from the next offset and appends it", async () => {
    const { logic, searchCalls, errors } = await startDashboard([
      { results: fixtureResults.slice(0, 2), hasMore: true, nextOffset: 2 },
      { results: fixtureResults.slice(2) },
    ]);

    await logic.loadMore();

    expect(searchCalls).toHaveLength(2);
    expect(searchCalls[1]).toMatchObject({ offset: 2 });
    expect(logic.state.filteredResults.map((result) => result.id)).toEqual(ids);
    expect(logic.state.loadMoreState).toBe("success");
    expect(logic.state.canLoadMore).toBe(false);
    expect(errors).toEqual([]);
  });

  it("leaves out a result of the next page that the list already shows", async () => {
    const extra = { ...fixtureResults[2], id: "extra-result" };
    const { logic } = await startDashboard([
      { results: fixtureResults.slice(0, 2), hasMore: true, nextOffset: 2 },
      { results: [fixtureResults[1], extra] },
    ]);

    await logic.loadMore();

    expect(logic.state.filteredResults.map((result) => result.id)).toEqual([
      ids[0],
      ids[1],
      extra.id,
    ]);
  });

  it("takes the load-more flag from the complete event", async () => {
    const noMore = await startDashboard([
      { results: fixtureResults, hasMore: true, complete: { hasMore: false } },
    ]);
    expect(noMore.logic.state.canLoadMore).toBe(false);

    const more = await startDashboard([
      { results: fixtureResults, complete: { hasMore: true, nextOffset: 3 } },
    ]);
    expect(more.logic.state.canLoadMore).toBe(true);
    expect(more.logic.state.activeSearchNextOffset).toBe(3);
  });

  it("runs a new search for a submitted query and replaces the results", async () => {
    const { logic, searchCalls } = await startDashboard([
      { results: fixtureResults },
      { results: fixtureResults.slice(1, 2) },
    ]);
    const query = fixtureTitles[1];

    logic.setQuery(query);
    await expect(logic.submitQuery()).resolves.toBe("submitted");

    expect(searchCalls).toHaveLength(2);
    expect(searchCalls[1]).toMatchObject({ query, offset: 0 });
    expect(logic.state.query).toBe(query);
    expect(logic.state.filteredResults.map((result) => result.id)).toEqual([
      ids[1],
    ]);
  });

  it("submits the draft query of the composer", async () => {
    const { logic, searchCalls, settle } = await startDashboard([
      { results: fixtureResults },
      { results: fixtureResults.slice(0, 1) },
    ]);
    const query = fixtureTitles[0];

    logic.setDraftQuery(query);
    expect(logic.state.draftQuery).toBe(query);
    await logic.submitDraftQuery();
    await settle();

    expect(logic.state.query).toBe(query);
    expect(searchCalls.at(-1)).toMatchObject({ query });
  });

  it("toggles and clears the selection of results", async () => {
    const { logic, settle, callsTo } = await startDashboard([
      { results: fixtureResults },
    ]);

    logic.toggleSelection(ids[0]);
    logic.toggleSelection(ids[1]);
    expect(logic.state.selectedContentIds).toEqual([ids[0], ids[1]]);
    logic.toggleSelection(ids[0]);
    expect(logic.state.selectedContentIds).toEqual([ids[1]]);
    logic.clearSelection();
    expect(logic.state.selectedContentIds).toEqual([]);
    await settle();
    expect(
      callsTo("searchPersistence", "setSelectedContentIds").length,
    ).toBeGreaterThan(0);
  });

  it("selects the range between the last selected result and an index", async () => {
    const { logic } = await startDashboard([{ results: fixtureResults }]);

    logic.toggleSelection(ids[0], { index: 0 });
    logic.selectRange(2);

    expect([...logic.state.selectedContentIds].sort()).toEqual([...ids].sort());
  });

  it("moves the keyboard focus through the results", async () => {
    const { logic } = await startDashboard([{ results: fixtureResults }]);
    logic.setViewMode("list");

    logic.navigateDown();
    expect(logic.state.selectedIndex).toBe(0);
    logic.navigateDown();
    expect(logic.state.selectedIndex).toBe(1);
    logic.navigateUp();
    expect(logic.state.selectedIndex).toBe(0);
    logic.focusResultIndex(2);
    expect(logic.getSelectedNavigableResultId()).toBe(ids[2]);
    logic.clearFocusedResultSelection();
    expect(logic.state.selectedIndex).toBeUndefined();
  });

  it("moves the keyboard focus between grid lanes", async () => {
    const { logic } = await startDashboard([{ results: fixtureResults }]);
    logic.setViewMode("grid");
    const item = (index: number, lane: number, start: number) => ({
      resultId: ids[index],
      navigationIndex: index,
      virtualIndex: index,
      lane,
      start,
      end: start + 100,
      center: start + 50,
    });
    logic.setGridNavigationItems([
      item(0, 0, 0),
      item(1, 1, 0),
      item(2, 0, 110),
    ]);

    logic.focusResultIndex(0);
    logic.navigateRight();
    expect(logic.state.selectedIndex).toBe(1);
    logic.navigateLeft();
    expect(logic.state.selectedIndex).toBe(0);
    logic.navigateDown();
    expect(logic.state.selectedIndex).toBe(2);
    logic.navigateUp({ select: true });
    expect(logic.state.selectedIndex).toBe(0);
    expect([...logic.state.selectedContentIds].sort()).toEqual(
      [ids[0], ids[1], ids[2]].sort(),
    );
  });

  it("removes the card of a cancelled PDF import and keeps the card of a failed one", async () => {
    const { logic, events } = await startDashboard([
      { results: fixtureResults },
    ]);
    for (const tempId of ["cancelled", "failed"]) {
      events.emitDetached({
        type: "dashboardPdfImportStarted",
        tempId,
        fileName: `${tempId}.pdf`,
        createdAt: 1,
      });
    }

    events.emitDetached({
      type: "dashboardPdfImportCancelled",
      tempId: "cancelled",
    });
    events.emitDetached({
      type: "dashboardPdfImportFailed",
      tempId: "failed",
      errorMessage: "PDF upload failed",
    });

    expect(
      logic.state.filteredResults.flatMap(
        ({ pendingPdfImport }) => pendingPdfImport ?? [],
      ),
    ).toEqual([
      {
        tempId: "failed",
        fileName: "failed.pdf",
        status: "failed",
        errorMessage: "PDF upload failed",
      },
    ]);
    expect(logic.state.filteredResults).toHaveLength(ids.length + 1);
  });

  it("starts no search after cleanup", async () => {
    const { logic, searchCalls } = await startDashboard([
      { results: fixtureResults, hasMore: true, nextOffset: 3 },
    ]);

    await logic.cleanup();
    await logic.loadMore();

    expect(searchCalls).toHaveLength(1);
  });
});

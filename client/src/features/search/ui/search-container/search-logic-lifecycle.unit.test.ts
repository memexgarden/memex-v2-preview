// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type {
  SearchContentMeta,
  SearchStreamEvent,
} from "@app/common/features/cloud-functions/services/types";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/page-interactions/id-policy";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-logic";
import youtubeVideoFixture from "@/features/testing/fixtures/content-types/youtube-video.json";
import mzhVideoFixture from "@/features/testing/fixtures/content-types/youtube-video-mzhIr7BfpI0.json";
import steveJobsVideoFixture from "@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json";
import { createRpcClient, createRpcServer } from "@/features/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/transports/direct";
import { setupContentScriptTestServices } from "@/services/content-script/tests";
import { createAppRuntimeConfig } from "@/services/shared/runtime-config";
import { createAppUICapabilities } from "@/ui-scripts/app-ui-capabilities";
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
  /** Keeps the stream open after the results until the Logic closes it. */
  hold?: boolean;
};

/**
 * Builds a SearchLogic with fake background modules. Each search returns the
 * next queued page, or an empty page.
 */
async function createSearchLogicHarness(options?: {
  inputs?: Partial<SearchLogicProps>;
  answers?: Record<string, unknown>;
  pages?: SearchPage[];
  /** A held stream closes when this promise settles. */
  streamReturn?: Promise<void>;
}) {
  const calls: BackgroundCall[] = [];
  const searchCalls: Record<string, unknown>[] = [];
  const pages = [...(options?.pages ?? [])];
  const answers = { ...DEFAULT_ANSWERS, ...options?.answers };
  const errors: ErrorHandlingBackgroundEvent[] = [];
  let closedStreams = 0;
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
          const answer = answers[`${module}.${method}`];
          return typeof answer === "function" ? answer(...args) : answer;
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
    if (page.hold) {
      let sent = false;
      const held: AsyncIterableIterator<SearchStreamEvent> & {
        return(): Promise<IteratorResult<SearchStreamEvent>>;
      } = {
        next: () => {
          if (sent) return new Promise(() => {});
          sent = true;
          return Promise.resolve({
            done: false,
            value: {
              type: "results",
              results: page.results,
              meta: { offset, limit: 20, returnedCount: page.results.length },
            },
          });
        },
        return: async () => {
          closedStreams += 1;
          await options?.streamReturn;
          return { done: true, value: undefined };
        },
        [Symbol.asyncIterator]: () => held,
      };
      return held;
    }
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
    initialInputs: {
      closeTab: () => {},
      disableSystemThemeDetection: true,
      skipStoredThemePreferenceRead: true,
    },
  });
  const shownErrors: unknown[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") shownErrors.push(event);
  });
  const inputs: SearchLogicProps = {
    globalState: globalLogic.state,
    events: globalLogic.events,
    uiCapabilities: createAppUICapabilities(),
    displayContext: "dashboard",
    ...options?.inputs,
  };
  const logic = new SearchLogic({
    services,
    bgModules,
    globalLogic,
    initialInputs: inputs,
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
    inputs,
    shownErrors,
    closedStreams: () => closedStreams,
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

async function startDashboard(
  options: Parameters<typeof createSearchLogicHarness>[0],
) {
  const harness = await createSearchLogicHarness(options);
  onTestFinished(harness.dispose);
  await harness.logic.initialize();
  await harness.settle();
  return harness;
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

describe("SearchLogic writes that finish after cleanup", () => {
  it("shows the red error of a failed delete that ends after cleanup", async () => {
    const deletion = deferred();
    const { logic, shownErrors, settle } = await startDashboard({
      answers: {
        "pageInteractions.deleteFailedUrlInboxEntry": () => deletion.promise,
      },
    });

    const removal = logic.removeFailedUrlInboxEntry(
      "123e4567-e89b-42d3-a456-426614174000",
    );
    await settle();
    await logic.cleanup();
    deletion.reject(new Error("Server unavailable"));
    await removal;

    expect(shownErrors).toEqual([
      expect.objectContaining({ type: "showError", errorCategory: "red" }),
    ]);
  });

  it("imports a mobile share once when the page closes during its removal", async () => {
    window.history.replaceState(
      null,
      "",
      "/?dataUrl=https%3A%2F%2Fexample.com%2Fshared&mobile_share_nonce=n1",
    );
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    const removal = deferred();
    const imports: unknown[] = [];
    const create = async (removePayload: () => Promise<void>) => {
      const harness = await createSearchLogicHarness({
        answers: {
          "searchPersistence.removePendingMobileSharePayload": removePayload,
        },
      });
      onTestFinished(harness.dispose);
      vi.spyOn(harness.globalLogic, "importDashboardUrls").mockImplementation(
        async (params) => {
          imports.push(params);
          return undefined as never;
        },
      );
      return harness;
    };

    const first = await create(() => removal.promise);
    await first.logic.initialize();
    await first.settle();
    const cleanup = first.logic.cleanup();
    removal.resolve();
    await cleanup;
    await first.settle();
    await first.logic.initialize();
    await first.settle();
    const second = await create(async () => undefined);
    await second.logic.initialize();
    await second.settle();

    expect(imports).toHaveLength(1);
    expect(window.location.search).toBe("");
  });

  it("deletes a result only after the user confirms", async () => {
    const { logic, callsTo } = await startDashboard({
      pages: [{ results: fixtureResults }],
    });
    logic.plugins.confirmation.mountDialog();

    const cancelled = logic.deleteEntity(ids[0]);
    expect(logic.plugins.confirmation.state.request).not.toBeNull();
    logic.plugins.confirmation.cancel();
    await cancelled;
    expect(callsTo("pageInteractions", "deletePage")).toEqual([]);

    const confirmed = logic.deleteEntity(ids[0]);
    logic.plugins.confirmation.confirm();
    await confirmed;
    expect(callsTo("pageInteractions", "deletePage")).toMatchObject([
      { args: [{ pageId: ids[0] }] },
    ]);
  });
});

describe("SearchLogic cleanup and restart", () => {
  it("closes the open search stream and waits until it has closed", async () => {
    const streamReturn = deferred();
    const { logic, closedStreams, settle } = await startDashboard({
      pages: [{ results: fixtureResults, hold: true }],
      streamReturn: streamReturn.promise,
    });
    expect(logic.state.filteredResults).toHaveLength(3);

    let isCleanedUp = false;
    const cleanup = logic.cleanup().then(() => {
      isCleanedUp = true;
    });
    await settle();
    expect(closedStreams()).toBeGreaterThan(0);
    expect(isCleanedUp).toBe(false);
    streamReturn.resolve();
    await cleanup;
    expect(isCleanedUp).toBe(true);
  });

  it("cancels a pending time range search", async () => {
    const { logic, searchCalls, settle } = await startDashboard({
      pages: [{ results: fixtureResults }],
    });

    await logic.setEndDate(fixtureResults[0].created_at + 1_000);
    await logic.cleanup();
    await logic.initialize();
    await settle();
    const searchesAfterRestart = searchCalls.length;
    await settle(1_100);

    expect(searchesAfterRestart).toBe(2);
    expect(searchCalls).toHaveLength(searchesAfterRestart);
  });

  it("waits for the restart before it reacts to a changed search scope", async () => {
    const { logic, inputs, searchCalls, settle, callsTo } =
      await startDashboard({ pages: [{ results: fixtureResults }] });

    await logic.cleanup();
    const restart = logic.initialize();
    logic.receiveInputs({ ...inputs, sharedSearchToken: "token-1" });
    await restart;
    await settle();

    expect(
      searchCalls.length + callsTo("search", "executeSharedSearch").length,
    ).toBe(2);
  });

  it("runs a new search and shows its results after a restart", async () => {
    const { logic, pages, searchCalls, settle } = await startDashboard({
      pages: [{ results: fixtureResults }],
    });

    await logic.cleanup();
    pages.push({ results: fixtureResults.slice(1) });
    await logic.initialize();
    await settle();

    expect(searchCalls).toHaveLength(2);
    expect(logic.state.loadState).toBe("success");
    expect(logic.state.filteredResults.map((result) => result.id)).toEqual(
      ids.slice(1),
    );
  });
});

import type { SearchStreamEvent } from "@app/common/features/cloud-functions/services/types";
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
import type { SearchResultEntity } from "../../../types";
import { SearchLogic } from "../logic";
import type { SearchLogicProps } from "../search-logic-types";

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
export const fixtureResults: SearchResultEntity[] = fixtures.map(toEntity);

/** Titles of the fixture results, used as queries. */
export const fixtureTitles = fixtures.map((fixture) => fixture.videoInfo.title);

export type BackgroundCall = {
  module: string;
  method: string;
  args: unknown[];
};

/** Answers of the fake background modules that the tests read. */
const DEFAULT_ANSWERS: Record<string, unknown> = {
  "search.listSharedSearchLinks": [],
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

export type SearchPage = {
  results: SearchResultEntity[];
  hasMore?: boolean;
  nextOffset?: number;
};

/**
 * Builds a SearchLogic with fake background modules. Each search returns the
 * next queued page, or an empty page.
 */
export async function createSearchLogicHarness(options?: {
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

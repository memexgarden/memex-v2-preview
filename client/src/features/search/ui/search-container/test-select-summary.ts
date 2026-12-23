import { onTestFinished, vi, expect } from "vitest";
import type { SearchChunkContext } from "@app/common/features/cloud-functions/services/types";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  LANDING_DEMO_ACCOUNT_EMAIL,
  LOCAL_LANDING_DEMO_OWNER_USER_ID,
  PRODUCTION_LANDING_DEMO_OWNER_USER_ID,
} from "@app/common/features/demo-mode/types";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type { SearchPerformanceEvent } from "@app/common/features/search-performance/types";
import type { UserDoc } from "@app/common/features/users/types";
import { mapDeterministicContentUuid } from "@app/common/features/core/utils/deterministic-content-uuid";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type { SearchPerformanceBackgroundRemoteInterface } from "@/features/search-performance/logic/types";
import youtubeVideoFixture from "@/features/testing/fixtures/content-types/youtube-video.json";
import steveJobsVideoFixture from "@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { SearchLogic, type SearchResultEntity } from "./logic";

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

export type PendingSummaryRead = {
  params: { contentEntityId: string };
  signal: AbortSignal | undefined;
  promise: Promise<SearchChunkContext | null>;
  resolve: (value: SearchChunkContext | null) => void;
  reject: (reason?: unknown) => void;
};

const buildYoutubeFixture = (fixture: YoutubeFixture) => {
  const entity: SearchResultEntity = {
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
  };
  const id = mapDeterministicContentUuid(`${entity.id}:summary:0`);
  const chunkContext: SearchChunkContext = {
    matchedSourceContentId: id,
    chunks: [
      {
        id,
        index: 0,
        type: "summary",
        text: fixture.videoInfo.description,
        metadata: {},
      },
    ],
  };
  return {
    entity,
    chunkContext,
    selected: { ...entity, searchChunkContext: chunkContext },
  };
};

const buildDemoUser = (id: string): UserDoc => ({
  id,
  created_at: 0,
  updated_at: 0,
  email: LANDING_DEMO_ACCOUNT_EMAIL,
  name: "Memex Landing Demo",
  picture: null,
  featurebaseJwtToken: "",
});

export const fixtureA = buildYoutubeFixture(youtubeVideoFixture);
export const fixtureB = buildYoutubeFixture(steveJobsVideoFixture);
export const localUser = buildDemoUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
export const prodUser = buildDemoUser(PRODUCTION_LANDING_DEMO_OWNER_USER_ID);

export const state = (
  selectSummaryState: TaskState,
  selectSummaryError: string | null = null,
  selectSummaryErrorEntityId: string | null = null,
) => ({
  selectSummaryState,
  selectSummaryError,
  selectSummaryErrorEntityId,
});

export const summaryState = (logic: SearchLogic) =>
  state(
    logic.state.selectSummaryState,
    logic.state.selectSummaryError,
    logic.state.selectSummaryErrorEntityId,
  );

export async function settleRead(
  read: PendingSummaryRead,
  outcome: "resolve" | "reject",
  errorMessage: string,
) {
  if (outcome === "resolve") {
    read.resolve(fixtureA.chunkContext);
  } else {
    read.reject(new Error(errorMessage));
  }
  await Promise.allSettled([read.promise]);
  await Promise.resolve();
}

export async function setupTest(options?: {
  initialUser?: UserDoc;
  displayContext?: "overlay-select" | "dashboard" | "sidebar";
}) {
  const reads: PendingSummaryRead[] = [];
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const onSelect = vi.fn((_entity: SearchResultEntity) => {});
  const onEscape = vi.fn(() => {});
  const getPreferredSummaryChunkContext = vi.fn(
    (
      params: { contentEntityId: string },
      callOptions?: { signal?: AbortSignal },
    ): Promise<SearchChunkContext | null> => {
      const deferred = Promise.withResolvers<SearchChunkContext | null>();
      reads.push({ params, signal: callOptions?.signal, ...deferred });
      return deferred.promise;
    },
  ) satisfies PageInteractionsBackgroundRemoteInterface["getPreferredSummaryChunkContext"];
  const recordSearchPerformanceEvent = vi.fn(
    async (_event: SearchPerformanceEvent): Promise<void> => {},
  ) satisfies SearchPerformanceBackgroundRemoteInterface["recordSearchPerformanceEvent"];

  const runtimeConfig = createAppRuntimeConfig();
  const webExtAPIs = setupMockChrome({
    tabId: 1,
    baseUrl: runtimeConfig.publicOrigin,
  });
  const rpcTransport = new DirectRpcTransport();
  const disposeRpcServer = createRpcServer(rpcTransport, {
    chatgptComposer: {
      events: new EventEmitter<unknown>(),
      remoteInterface: { hasHostConnection: async () => false },
    },
    settings: {
      events: new EventEmitter<unknown>(),
      remoteInterface: { getLocalSetting: async () => null },
    },
    searchPersistence: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {
        getGridMaxColumnCount: async () => null,
        getSelectedContentIds: async () => [],
        getPendingMobileSharePayload: async () => null,
      },
    },
    errorHandling: {
      events: errorHandlingEvents,
      remoteInterface: {},
    },
  });

  const rpcBgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const pageInteractions = new Proxy(rpcBgModules.pageInteractions, {
    get(target, property, receiver) {
      if (property === "getPreferredSummaryChunkContext") {
        return getPreferredSummaryChunkContext;
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const searchPerformance = new Proxy(rpcBgModules.searchPerformance, {
    get(target, property, receiver) {
      if (property === "recordSearchPerformanceEvent") {
        return recordSearchPerformanceEvent;
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const bgModules: BackgroundModuleRemoteInterfaces = new Proxy(rpcBgModules, {
    get(target, property, receiver) {
      if (property === "pageInteractions") {
        return pageInteractions;
      }
      if (property === "searchPerformance") {
        return searchPerformance;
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
  const shownErrors: unknown[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") shownErrors.push(event);
  });
  if (options?.initialUser) {
    globalLogic.acceptAuthenticatedUser(options.initialUser);
  }
  const logic = new SearchLogic({
    services,
    bgModules,
    globalLogic,
    initialInputs: {
      globalState: globalLogic.state,
      events: globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      displayContext: options?.displayContext ?? "overlay-select",
      contentEntitySetLoadState: "running",
      onSelect,
      onEscape,
    },
  });

  onTestFinished(async () => {
    await logic.cleanup();
    disposeRpcServer();
    rpcTransport.destroy();
  });

  await logic.initialize();
  expect(summaryState(logic)).toEqual(state("pristine"));

  const startSelection = (entity: SearchResultEntity) => {
    const readIndex = reads.length;
    const promise = logic.handleSelectSummary(entity);
    const read = reads[readIndex];
    if (!read) {
      throw new Error(
        `Expected summary read #${readIndex + 1} to have started`,
      );
    }
    expect(read.params).toEqual({ contentEntityId: entity.id });
    expect(read.signal).toBeInstanceOf(AbortSignal);
    expect(read.signal?.aborted).toBe(false);
    expect(summaryState(logic)).toEqual(state("running"));
    return { promise, read };
  };

  const failCardSelection = async (
    entity: SearchResultEntity,
    error: Error = new Error("Summary chunk read failed"),
  ) => {
    logic.setSelectedReferenceMode("summary");
    const readIndex = reads.length;
    void logic.selectResultEntity(entity);
    const read = reads[readIndex];
    if (!read) {
      throw new Error(
        `Expected summary read #${readIndex + 1} to have started`,
      );
    }
    read.reject(error);
    await vi.waitFor(() =>
      expect(summaryState(logic)).toEqual(
        state("error", error.message, entity.id),
      ),
    );
    return read;
  };

  const expectSelected = (expected: SearchResultEntity) => {
    expect(summaryState(logic)).toEqual(state("success"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(expected);
  };

  const expectNoErrors = () => {
    expect(capturedErrors).toEqual([]);
    expect(shownErrors).toEqual([]);
    expect(logger.entries).toEqual([]);
  };

  return {
    logic,
    globalLogic,
    reads,
    shownErrors,
    logger,
    onSelect,
    onEscape,
    capturedErrors,
    startSelection,
    failCardSelection,
    expectSelected,
    expectNoErrors,
  };
}

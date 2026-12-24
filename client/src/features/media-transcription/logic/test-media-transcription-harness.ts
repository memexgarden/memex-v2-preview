import { expect, onTestFinished, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  LANDING_DEMO_ACCOUNT_EMAIL,
  LOCAL_LANDING_DEMO_OWNER_USER_ID,
} from "@app/common/features/demo-mode/types";
import type { MediaTranscription } from "@app/common/features/media-transcription/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import {
  createRpcClient,
  createRpcServer,
  isAbortError,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { MediaTranscriptionBackgroundLogic } from "./media-transcription-background-logic";
import { TestAudioExtractionService } from "../services/test-service";
import { VideoTranscriptSidebarLogic } from "../ui/sidebar-view/video-transcript-sidebar-logic";

const API_URL = "http://127.0.0.1:54321";

interface CapturedRequest {
  table: string;
  url: URL;
  signal: AbortSignal | undefined;
  respondJson: (body: unknown) => void;
}

function assertInstance<T>(val: unknown, ctor: new (...args: never[]) => T): T {
  if (!(val instanceof ctor)) throw new Error(`Expected ${ctor.name}`);
  return val;
}

export async function expectAbort(promise: Promise<unknown>) {
  const err = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(isAbortError(err)).toBe(true);
}

export function createVideo(fixture: MediaTranscription) {
  const video = document.createElement("video");
  video.src = fixture.metadata.current_src;
  Object.defineProperty(video, "duration", {
    value: fixture.metadata.duration,
  });
  return video;
}

function createPostgrestFetch() {
  const tables = new Set([
    "media_transcriptions",
    "content_entities",
    "user_profiles",
  ]);
  const jsonInit = {
    status: 200,
    headers: { "content-type": "application/json" },
  };
  const requests: CapturedRequest[] = [];
  let cursor = 0;
  let wake: ((req: CapturedRequest) => void) | undefined;

  const next = (): Promise<CapturedRequest> =>
    cursor < requests.length
      ? Promise.resolve(requests[cursor++])
      : new Promise((resolve) => {
          if (wake) throw new Error("Expected sequential next() calls");
          wake = resolve;
        });

  const fetchImpl: typeof fetch = (input, init) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
    );
    const table = url.pathname.split("/").pop() ?? "";
    if (!tables.has(table)) {
      return Promise.reject(new Error(`Unexpected table: ${table}`));
    }
    const signal =
      init?.signal ??
      (input instanceof Request ? input.signal : undefined) ??
      undefined;
    return new Promise<Response>((resolve, reject) => {
      const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
      const req: CapturedRequest = {
        table,
        url,
        signal,
        respondJson: (body) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(new Response(JSON.stringify(body), jsonInit));
        },
      };
      requests.push(req);
      if (wake) {
        const fn = wake;
        wake = undefined;
        cursor += 1;
        fn(req);
      }
      if (signal?.aborted) onAbort();
      else signal?.addEventListener("abort", onAbort, { once: true });
    });
  };

  return { fetch: fetchImpl, requests, next };
}

type PostgrestMock = ReturnType<typeof createPostgrestFetch>;

export async function nextLookup(postgrest: PostgrestMock) {
  const req = await postgrest.next();
  expect(req.table).toBe("media_transcriptions");
  expect(req.signal?.aborted).toBe(false);
  return req;
}

export async function completeEnsure(
  postgrest: PostgrestMock,
  expectedId: string,
  opts?: { entitlement?: boolean; beforeRespond?: () => void },
) {
  const existing = await postgrest.next();
  expect(existing.table).toBe("content_entities");
  expect(existing.url.searchParams.get("external_id")).toBe(`eq.${expectedId}`);
  opts?.beforeRespond?.();
  expect(existing.signal?.aborted ?? false).toBe(false);
  existing.respondJson([]);

  if (opts?.entitlement === false) return;
  const entitlement = await postgrest.next();
  expect(entitlement.table).toBe("user_profiles");
  expect(entitlement.url.searchParams.get("id")).toBe(
    `eq.${LOCAL_LANDING_DEMO_OWNER_USER_ID}`,
  );
  expect(entitlement.signal?.aborted ?? false).toBe(false);
  // Seeded entitlement row from server/database/seed/seed.sql.
  entitlement.respondJson({
    entitlements: {
      status: "active",
      usageBalancePaygMicros: 1_000_000,
      usageBalanceSubscriptionMicros: 0,
    },
  });
}

let dbSeq = 0;

export function setupHarness() {
  const transport = new DirectRpcTransport();
  const postgrest = createPostgrestFetch();
  const db = createClient<CommonDatabase>(API_URL, "local-anon-key", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `mt-cancel-${++dbSeq}`,
    },
    global: { fetch: postgrest.fetch },
  });
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: API_URL });
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
  };
  const getUrl = () => API_URL;
  const bgServices = setupBackgroundTestServices({
    webExtAPIs,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: getUrl,
    getFunctionsUrl: getUrl,
    ...rpc,
  });
  vi.spyOn(bgServices.auth, "getCurrentUser").mockResolvedValue({
    uid: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    isAnonymous: false,
    email: LANDING_DEMO_ACCOUNT_EMAIL,
    displayName: null,
    photoURL: null,
    created_at: null,
  });

  const cloudFunctions = assertInstance(
    bgServices.cloudFunctions,
    TestCloudFunctionsService,
  );
  const bgErrors = assertInstance(
    bgServices.errorHandling,
    InMemoryErrorHandlingService,
  ).errors;

  const savedIds: string[] = [];
  cloudFunctions.setMockResponse(
    "save-content-entity",
    async (payload?: Record<string, unknown>) => {
      const data = payload?.data;
      if (
        data &&
        typeof data === "object" &&
        "id" in data &&
        typeof data.id === "string"
      ) {
        savedIds.push(data.id);
      }
      return { entity: data, entities: data ? [data] : [] };
    },
  );

  const mediaTranscription = new MediaTranscriptionBackgroundLogic({
    webExtAPIs,
    services: bgServices,
    storage: setupStorage({ database: createDatabaseService(db) }),
    ...rpc,
  });
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const uiErrors: ErrorHandlingBackgroundEvent[] = [];
  errorEvents.listen((event) => void uiErrors.push(event));

  const unregister = createRpcServer(transport, {
    mediaTranscription,
    errorHandling: { events: errorEvents, remoteInterface: {} },
  });
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(transport);

  onTestFinished(async () => {
    unregister();
    transport.destroy();
    await mediaTranscription.cleanup();
  });

  return {
    transport,
    webExtAPIs,
    postgrest,
    mediaTranscription,
    bgModules,
    bgErrors,
    cloudFunctions,
    savedIds,
    uiErrors,
  };
}

export function setupSidebar(initialFixture: MediaTranscription) {
  const h = setupHarness();
  const uiServices = {
    ...setupContentScriptTestServices({
      webExtAPIs: h.webExtAPIs,
      window,
      document,
      runtimeConfig: createAppRuntimeConfig(),
      bgModules: h.bgModules,
    }),
    logger: new MemoryLoggerService(),
  };
  const audioExtraction = assertInstance(
    uiServices.audioExtraction,
    TestAudioExtractionService,
  );
  const globalLogic = new ContentScriptGlobalUILogic({
    services: uiServices,
    bgModules: h.bgModules,
    rpcTransport: h.transport,
    createPluginFactories: createGlobalUIPluginFactories,
    initialInputs: {
      unmountContentScript: () => {},
      disableSystemThemeDetection: true,
      skipStoredThemePreferenceRead: true,
    },
  });
  onTestFinished(() => globalLogic.cleanup());

  const baseInputs = {
    globalState: globalLogic.state,
    events: globalLogic.events,
    uiCapabilities: createAppUICapabilities(),
  };
  const toInputs = (
    fixture: MediaTranscription,
    videoElement = createVideo(fixture),
  ) => ({
    ...baseInputs,
    videoElement,
    videoMetadata: fixture.metadata,
    videoIdentifiers: fixture.identifiers,
  });
  const logic = new VideoTranscriptSidebarLogic({
    services: uiServices,
    globalLogic,
    bgModules: h.bgModules,
    initialInputs: toInputs(initialFixture),
  });
  onTestFinished(() => logic.cleanup());
  return {
    ...h,
    logic,
    audioExtraction,
    toInputs,
  };
}

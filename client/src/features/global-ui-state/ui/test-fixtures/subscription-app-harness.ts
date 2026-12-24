import { createClient } from "@supabase/supabase-js";
import type { RealtimeChannel, RealtimeClient } from "@supabase/realtime-js";
import { onTestFinished } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  LANDING_DEMO_ACCOUNT_EMAIL,
  LOCAL_LANDING_DEMO_OWNER_USER_ID,
} from "@app/common/features/demo-mode/types";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupCoreBackgroundModules } from "@/features/core/live/background-worker/core-modules";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { attachMemexAuthClient } from "@/features/auth/utils/data-client-auth";
import type { MemexAuthClientServiceInterface } from "@/features/auth/services/types";
import type { MemexAuthSession } from "@/features/auth/types";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import { TestContentExtractionService } from "@/features/content-extraction/services/test-service";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setCurrentPageUrl } from "./content-script-harness";

const API_URL = "http://127.0.0.1:54321";

// Seeded page row from server/database/seed/landing-demo-web-summary.sql.
export const DEMO_PAGE_ID = "2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49";
const DEMO_PAGE_URL =
  "https://www.slatestarcodexabridged.com/Meditations-On-Moloch";

// Captured receipt from youtube-shorts-content-script-logic.test.ts.
export const CAPTURED_SAVE_RECEIPT = {
  ok: true,
  processingRequestId: "4c9aaa32-1964-4c59-b9f5-786fe0e2d987",
};

const DEMO_SETTINGS = structuredClone(SETTINGS_CONFIG) as UserSettings;
const DEMO_CREATED_AT = "2026-05-05T04:17:09.962963+00:00";

const DEMO_BOOT_BUNDLE = {
  userId: LOCAL_LANDING_DEMO_OWNER_USER_ID,
  profile: {
    user_id: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    updated_at: "2026-05-05T04:17:10.055774+00:00",
    entitlements: {
      createdAt: 1,
      updatedAt: 1,
      status: "active",
      usageBalancePaygMicros: 100_000_000,
    },
    settings: DEMO_SETTINGS,
    featurebase_jwt_token: "",
    featurebase_signed_up: false,
    beta_channel: false,
    is_admin: false,
    likely_time_zone: null,
    likely_time_zone_source: null,
    signup_ip_address: null,
    signup_ip_address_source: null,
    onboarding_path: null,
  },
  publicProfile: {
    user_id: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    display_name: "Memex Landing Demo",
    bio: null,
    memex_handle: "landing-demo",
    metadata: {},
  },
  libraryResources: {
    views: [],
    tags: [],
    tagFolders: [],
    tagsIncluded: true,
  },
};

const EMPTY_TABLES = new Set([
  "content_entities",
  "user_content_entities",
  "content_entities_relationships",
  "user_tags",
]);

type ChannelHandle = {
  topic: string;
  emitStatus(status: string, error?: Error): void;
};

let dbSeq = 0;

export const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

export const buildDemoSession = (): MemexAuthSession => ({
  access_token: "test-access-token",
  refresh_token: "test-refresh-token",
  expires_in: 3600,
  token_type: "bearer",
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: {
    id: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    email: LANDING_DEMO_ACCOUNT_EMAIL,
    is_anonymous: false,
    created_at: DEMO_CREATED_AT,
    user_metadata: { name: "Memex Landing Demo" },
  },
});

/**
 * Wires the real global UI Logic, RPC transport, core Background modules,
 * Storage classes and Realtime Services. Doubles sit only at external
 * Service boundaries (PostgREST HTTP, Realtime SDK, Cloud Functions and Auth).
 */
export async function setupSubscriptionApp<
  Mode extends "options" | "content-script",
>(options: {
  mode: Mode;
  onWaitStatus?: (count: number) => Promise<Response> | Response;
  onAutoTaggingRules?: () => Promise<Response> | Response;
  onContentEntities?: () => void;
  getSessionOverride?: () => Promise<MemexAuthSession | null>;
}) {
  const bgTransport = new DirectRpcTransport();
  const uiTransport = new DirectRpcTransport();
  let waitStatusCount = 0;

  const postgrestFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname.replace(/^\/rest\/v1\//, "");
    if (path === "rpc/memex_get_current_user_boot_bundle") {
      return jsonResponse(DEMO_BOOT_BUNDLE);
    }
    if (path === "rpc/memex_get_current_user_settings") {
      return jsonResponse(DEMO_SETTINGS);
    }
    if (path === "rpc/list_library_resources") {
      return jsonResponse({ views: [], tags: [], tagFolders: [] });
    }
    if (path === "rpc/get_personal_page_status") return jsonResponse([]);
    if (path === "rpc/get_content_processing_wait_status") {
      waitStatusCount += 1;
      return options.onWaitStatus
        ? options.onWaitStatus(waitStatusCount)
        : jsonResponse(null);
    }
    if (path === "rpc/get_content_entities") {
      options.onContentEntities?.();
      return jsonResponse([]);
    }
    if (path === "user_auto_tagging_rules") {
      return options.onAutoTaggingRules
        ? options.onAutoTaggingRules()
        : jsonResponse([]);
    }
    if (path === "content_processing_requests") return jsonResponse(null);
    if (EMPTY_TABLES.has(path)) return jsonResponse([]);
    if (path === "user_profiles") {
      return jsonResponse([DEMO_BOOT_BUNDLE.profile]);
    }
    if (path === "user_public_profiles") {
      return jsonResponse([DEMO_BOOT_BUNDLE.publicProfile]);
    }
    throw new Error(`Unexpected PostgREST request: ${request.method} ${path}`);
  };

  const db = createClient<CommonDatabase>(API_URL, "local-anon-key", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `global-ui-subscriptions-${++dbSeq}`,
    },
    global: { fetch: postgrestFetch },
  });

  const activeChannels = new Set<RealtimeChannel>();
  const removedChannels: RealtimeChannel[] = [];
  const channelHandles: ChannelHandle[] = [];
  const realtime: Pick<RealtimeClient, "setAuth" | "channel"> = {
    setAuth: async () => {},
    channel(topic: string) {
      let statusListener: ((status: string, error?: Error) => void) | undefined;
      const channel = {
        on(
          _type: string,
          _event: object,
          _listener: (message: unknown) => void,
        ) {
          return channel;
        },
        subscribe(listener: (status: string, error?: Error) => void) {
          statusListener = listener;
          if (topic.startsWith("user-content-changes:")) listener("SUBSCRIBED");
          return channel;
        },
      } as RealtimeChannel;
      activeChannels.add(channel);
      channelHandles.push({
        topic,
        emitStatus: (status, error) => statusListener?.(status, error),
      });
      return channel;
    },
  };
  Object.assign(db, {
    loadRealtime: async () => realtime as RealtimeClient,
    removeChannel: async (channel: RealtimeChannel) => {
      activeChannels.delete(channel);
      removedChannels.push(channel);
      return "ok" as const;
    },
  });

  const demoSession = buildDemoSession();
  let customGetSession: typeof options.getSessionOverride;
  const unsupported = async (): Promise<never> => {
    throw new Error("Unexpected auth client operation");
  };
  const authClient: MemexAuthClientServiceInterface = {
    startBrowserSignIn: unsupported,
    getSession: () =>
      customGetSession ? customGetSession() : Promise.resolve(demoSession),
    subscribe: () => () => {},
    refreshSession: async () => demoSession,
    getUser: async () => demoSession.user,
    restoreSession: unsupported,
    signIn: unsupported,
    signInWith: unsupported,
    signInWhenSignedOut: unsupported,
    exchangeCodeForSession: unsupported,
    updateUser: unsupported,
    signOut: async () => {},
    handleRejectedSession: async () => {},
  };
  attachMemexAuthClient(db, authClient);

  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: API_URL });
  Object.assign(webExtAPIs.runtime, {
    id: webExtAPIs.runtime.id || "memex-test-extension",
  });
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(bgTransport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(bgTransport),
  };
  const bgServices = setupBackgroundTestServices({
    webExtAPIs,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => API_URL,
    getFunctionsUrl: () => API_URL,
    ...rpc,
  });

  if (!(bgServices.cloudFunctions instanceof TestCloudFunctionsService)) {
    throw new Error("Expected TestCloudFunctionsService");
  }
  bgServices.cloudFunctions.setMockResponse(
    "save-content-entity",
    async () => CAPTURED_SAVE_RECEIPT,
  );
  bgServices.cloudFunctions.setMockResponse("get-current-user-settings", {
    settings: DEMO_SETTINGS,
  });

  const bgErrorService =
    bgServices.errorHandling instanceof InMemoryErrorHandlingService
      ? bgServices.errorHandling
      : null;

  const coreModules = setupCoreBackgroundModules({
    webExtAPIs,
    services: bgServices,
    storage: setupStorage({ database: createDatabaseService(db) }),
    disableExtensionAuthSync: true,
    ...rpc,
  });
  await coreModules.errorHandling.initialize();
  await coreModules.auth.initialize();
  await coreModules.pageInteractions.initialize();
  customGetSession = options.getSessionOverride;

  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  coreModules.errorHandling.events.listen((event) => {
    capturedErrors.push(event);
  });

  const disposeRpcServer = createRpcServer(bgTransport, coreModules);
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(bgTransport);

  const uiServices = {
    ...setupContentScriptTestServices({
      webExtAPIs,
      window,
      document,
      runtimeConfig: createAppRuntimeConfig(),
      bgModules,
    }),
    webExtension: new WebExtensionService({ runtime: webExtAPIs.runtime }),
    logger: new MemoryLoggerService(),
  };

  if (options.mode === "content-script") {
    setCurrentPageUrl(DEMO_PAGE_URL);
    if (uiServices.contentExtraction instanceof TestContentExtractionService) {
      uiServices.contentExtraction.setPageContent({
        cleanedHtml: "<html><body><p>Meditations On Moloch</p></body></html>",
        innerText: "Meditations On Moloch",
      });
    }
  }

  const commonDeps = {
    services: uiServices,
    bgModules,
    rpcTransport: uiTransport,
    createPluginFactories: createGlobalUIPluginFactories,
  };
  const globalLogic = (
    options.mode === "options"
      ? new OptionsScriptGlobalUILogic({
          ...commonDeps,
          initialInputs: {
            closeTab: () => {},
            disableSystemThemeDetection: true,
            skipStoredThemePreferenceRead: true,
          },
        })
      : new ContentScriptGlobalUILogic({
          ...commonDeps,
          initialInputs: {
            unmountContentScript: () => {},
            disableSystemThemeDetection: true,
            skipStoredThemePreferenceRead: true,
          },
        })
  ) as Mode extends "options"
    ? OptionsScriptGlobalUILogic
    : ContentScriptGlobalUILogic;

  const events: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    events.push(event);
  });

  onTestFinished(async () => {
    await globalLogic.cleanup();
    await coreModules.pageInteractions.cleanup();
    await coreModules.auth.cleanup();
    await coreModules.errorHandling.cleanup();
    disposeRpcServer();
    bgTransport.destroy();
    uiTransport.destroy();
    setCurrentPageUrl(null);
  });

  await globalLogic.initialize();

  return {
    globalLogic,
    coreModules,
    capturedErrors,
    bgErrors: bgErrorService?.errors ?? [],
    events,
    activeChannels,
    removedChannels,
    channelHandles,
    getWaitStatusCount: () => waitStatusCount,
    setGetSession: (fn: typeof customGetSession) => {
      customGetSession = fn;
    },
  };
}

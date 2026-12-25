// @vitest-environment happy-dom
import { createClient } from "@supabase/supabase-js";
import type { DetachedWindowAPI } from "happy-dom";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { SAVE_INSUFFICIENT_CREDITS_ERROR_CODE } from "@app/common/features/entitlements/types";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createPageInteractionsBackground } from "@/features/core/live/create-page-interactions-background";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { MemexAuthClientService } from "@/features/auth/services/memex-auth-client-service";
import { attachMemexAuthClient } from "@/features/auth/utils/data-client-auth";
import { createInstanceAuthRequest } from "@/features/auth/utils/instance-api";
import type { MemexAuthSession } from "@/features/auth/types";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { ErrorHandlingBackgroundLogic } from "@/features/error-handling/logic/error-handling-background-logic";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import { createPageScope } from "@/features/mobile-sidebar-page/utils/page-bridge/page-scope";
import { toModule } from "@/features/mobile-sidebar-page/utils/page-bridge/scoped-module-sanitizers";
import { createScopedSettingsModule } from "@/features/mobile-sidebar-page/utils/page-bridge/scoped-settings-module";
import { SettingsBackgroundLogic } from "@/features/settings/logic/settings-background-logic";
import { ChromeExtensionManagementService } from "@/features/settings/services/chrome-extension-management-service";
import { SettingsLocalStorage } from "@/features/settings/storage/settings-local-storage";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupStorage } from "@/features/core/live/storage";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { renderCapturedShortsDom } from "./test-captured-shorts-dom";

declare const happyDOM: DetachedWindowAPI;

const SHORT_ID = "qO_k1cFiMBM";
const CANONICAL_SHORT_URL = `https://www.youtube.com/shorts/${SHORT_ID}`;
const API_URL = "http://127.0.0.1:54321";

// Captured 2026-12-19 in an e2e namespace from the accounts of
// shorts-like-save.e2e.ts (Like on) and youtube-shorts-save-types-setting.e2e.ts
// (Like turned off). Their memex_get_current_user_settings answers differ only
// in the entry kept here; RECEIPT is the first account's Like save receipt.
const LIKE_AND_BOOKMARK_ON = capturedAccount(
  "4767a0e9-602e-4163-bdb7-6634630bd2d9",
  "2026-12-19T11:48:37.584Z",
  ["like", "bookmark"],
  {
    like: "29c49a6d-63ca-4da3-b181-934a0226ee17",
    bookmark: "94e2926c-84bd-4506-8f3d-5645f78c0695",
  },
);
const LIKE_OFF = capturedAccount(
  "e46e2940-ecd2-4fac-aa1f-b2f867024714",
  "2026-12-19T11:52:00.127Z",
  ["bookmark"],
  {
    like: "e0de32fa-8d1b-481d-980e-39a43808ba1c",
    bookmark: "698dfe26-9549-4c52-bdf7-eb4a0cb6e976",
  },
);
const RECEIPT = {
  ok: true,
  processingRequestId: "4c9aaa32-1964-4c59-b9f5-786fe0e2d987",
};

function capturedAccount(
  userId: string,
  createdAt: string,
  enabledSaveTypes: string[],
  tagIds: { like: string; bookmark: string },
) {
  const tagRow = (id: string, name: string, specialType: string) => ({
    id,
    user_id: userId,
    name,
    created_at: createdAt,
    updated_at: createdAt,
    special_type: specialType,
    type: "tag",
    normalized_name: "",
    kind: null,
    description: null,
    tag_type: null,
    external_id: null,
    avatar_path: null,
    hidden: false,
  });
  return {
    userId,
    createdAt,
    tagIds,
    storedSettings: { youtubeShortsIntegration: { enabledSaveTypes } },
    tagRows: [
      tagRow(tagIds.like, "Like", "like"),
      tagRow(tagIds.bookmark, "Bookmark", "bookmark"),
    ],
  };
}

const click = (id: string, target = "") =>
  (document.querySelector(`#${id} ${target}`.trim()) as HTMLElement).click();

/** PostgREST of the captured account: its settings and its special tags. */
function createPostgrestFetch(account: typeof LIKE_OFF) {
  const requests: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const path = url.pathname.replace("/rest/v1/", "");
    requests.push(`${request.method} ${path}`);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      });
    if (path === "rpc/memex_get_current_user_settings") {
      return json(account.storedSettings);
    }
    if (path === "user_tags" && request.method === "GET") {
      return json(
        account.tagRows.filter(
          (row) =>
            url.searchParams.get("user_id") === `eq.${row.user_id}` &&
            url.searchParams.get("special_type") === `eq.${row.special_type}`,
        ),
      );
    }
    throw new Error(`Unexpected request: ${request.method} ${url}`);
  };
  return { fetch: fetchImpl, requests };
}

/** The window of the page. It records a page to open and does not open it. */
function createPageWindow(onOpen: (url: string) => void): Window {
  return new Proxy<Window>(window, {
    get(target, key) {
      if (key === "open") {
        return (url: string | URL) => {
          onOpen(String(url));
          return null;
        };
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

let dbSeq = 0;

async function setupShortsPage(
  account: typeof LIKE_OFF,
  options?: { mobilePageBridge?: boolean },
) {
  happyDOM.setURL(`${CANONICAL_SHORT_URL}?feature=share`);
  const bgTransport = new DirectRpcTransport();
  const postgrest = createPostgrestFetch(account);
  const db = createClient<CommonDatabase>(API_URL, "local-anon-key", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `yt-shorts-${++dbSeq}`,
    },
    global: { fetch: postgrest.fetch },
  });
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: API_URL });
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
  const storageKey = `shorts-owner-${dbSeq}`;
  const session: MemexAuthSession = {
    user: { id: account.userId, created_at: account.createdAt },
    access_token: crypto.randomUUID(),
    refresh_token: crypto.randomUUID(),
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    expires_in: 3600,
    token_type: "bearer",
  };
  window.sessionStorage.setItem(storageKey, JSON.stringify(session));
  onTestFinished(() => window.sessionStorage.removeItem(storageKey));
  attachMemexAuthClient(
    db,
    new MemexAuthClientService({
      request: createInstanceAuthRequest({
        getPublishableKey: () => "local-anon-key",
        getApiUrl: () => API_URL,
        fetch: postgrest.fetch,
      }),
      storageKey,
      storage: window.sessionStorage,
      detectSessionInUrl: false,
      observeStorage: () => () => {},
      reportError: (error) => {
        throw error;
      },
    }),
  );

  const saveRequests: Array<Record<string, unknown> | undefined> = [];
  let answerSave: () => Promise<unknown> = async () => RECEIPT;
  if (!(bgServices.cloudFunctions instanceof TestCloudFunctionsService)) {
    throw new Error("Expected the test cloud functions service");
  }
  bgServices.cloudFunctions.setMockResponse(
    "save-content-entity",
    async (payload?: Record<string, unknown>) => {
      saveRequests.push(payload);
      return answerSave();
    },
  );

  const deps = {
    webExtAPIs,
    services: bgServices,
    storage: setupStorage({ database: createDatabaseService(db) }),
    ...rpc,
  };
  const errorHandling = new ErrorHandlingBackgroundLogic(deps);
  await errorHandling.initialize();
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  errorHandling.events.listen((event) => {
    capturedErrors.push(event);
  });
  const pageInteractions = createPageInteractionsBackground({
    ...deps,
    annotationBackups: new GlobalUIStorage({
      storage: webExtAPIs.storage.local,
      locks: navigator.locks,
    }),
  });
  const settings = new SettingsBackgroundLogic({
    ...deps,
    localSettingsStorage: new SettingsLocalStorage({
      storage: webExtAPIs.storage.local,
      originLocalStorage: window.localStorage,
    }),
    extensionManagement: new ChromeExtensionManagementService({
      browser: webExtAPIs,
    }),
  });
  bgTransport.register(
    "auth",
    toModule({ getCurrentAuthUser: () => bgServices.auth.getCurrentUser() }),
  );
  const unregisterBackground = createRpcServer(bgTransport, {
    settings,
    pageInteractions,
    errorHandling,
  });
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(bgTransport);
  const openedUrls: string[] = [];
  const contentScriptDeps = {
    webExtAPIs: setupMockChrome({ tabId: 1, baseUrl: API_URL }),
    window: createPageWindow((url) => openedUrls.push(url)),
    document,
    runtimeConfig: createAppRuntimeConfig(),
  };

  // On mobile, settings reach the page through the app's page bridge, which
  // answers with the entry of the page's site only.
  const pageTransport = new DirectRpcTransport();
  let unregisterPageBridge = () => {};
  if (options?.mobilePageBridge) {
    const appServices = setupContentScriptTestServices({
      ...contentScriptDeps,
      bgModules,
    });
    // The app side does not start the site logic, so it runs no Shorts click
    // listener of its own.
    const globalLogic = new OptionsScriptGlobalUILogic({
      services: appServices,
      bgModules,
      rpcTransport: bgTransport,
      createPluginFactories: createGlobalUIPluginFactories,
      initialInputs: {
        closeTab: () => {},
        disableSystemThemeDetection: true,
        skipStoredThemePreferenceRead: true,
      },
    });
    const scope = {
      ...createPageScope({
        documentKey: SHORT_ID,
        pageUrl: window.location.href,
        title: document.title,
      }),
      pageId: SHORT_ID,
    };
    pageTransport.register(
      "settings",
      createScopedSettingsModule({
        bgModules,
        globalLogic,
        requireScope: async () => scope,
        getPageUserId: () => null,
        answer: (_scope, value) => value,
      }),
    );
    unregisterPageBridge = createRpcServer(pageTransport, {
      pageInteractions,
      errorHandling,
    });
  }

  const services = setupContentScriptTestServices({
    ...contentScriptDeps,
    bgModules: options?.mobilePageBridge
      ? createRpcClient<BackgroundModuleRemoteInterfaces>(pageTransport)
      : bgModules,
    // The page on a phone has its account in its state, and no auth calls.
    ...(options?.mobilePageBridge && {
      readSaveAccount: createPageStateAccountReader(() => ({
        id: account.userId,
      })),
    }),
  });
  const uiEvents = new EventEmitter<ExtUIEvent>();
  const notifications: ExtUIEvent[] = [];
  uiEvents.listen((event) => {
    notifications.push(event);
  });
  // `siteLogics` starts the Shorts Logic, as in the content script.
  const { logic: youtubeShorts } = await setupLogicTest(
    { skipInitialization: true },
    () => services.youtubeShorts,
  );
  youtubeShorts.attachEvents(uiEvents);
  await services.siteLogics.initialize();

  onTestFinished(async () => {
    await services.siteLogics.cleanup();
    unregisterPageBridge();
    unregisterBackground();
    pageTransport.destroy();
    bgTransport.destroy();
    await errorHandling.cleanup();
  });

  return {
    youtubeShorts,
    openedUrls,
    postgrest,
    saveRequests,
    capturedErrors,
    notifications,
    statuses: () => notifications.map((n) => "status" in n && n.status),
    failSavesWith: (error: Error) => {
      answerSave = async () => {
        throw error;
      };
    },
  };
}

const receiptSave = (tagId: string) => ({
  data: { url: CANONICAL_SHORT_URL },
  tag_ids: [tagId],
  responseMode: "receipt",
});

describe("YouTube Shorts content script", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("saves the Short with the Like tag when its Like button is clicked", async () => {
    renderCapturedShortsDom();
    const page = await setupShortsPage(LIKE_AND_BOOKMARK_ON);

    click("shorts-like-btn");

    await vi.waitFor(() =>
      expect(page.statuses()).toEqual(["saving", "success"]),
    );
    expect(page.saveRequests).toEqual([
      receiptSave(LIKE_AND_BOOKMARK_ON.tagIds.like),
    ]);
    expect(page.notifications).toMatchObject([
      { notificationType: "youtubeShorts" },
      {
        notificationType: "youtubeShorts",
        saveRequest: {
          processingRequestId: RECEIPT.processingRequestId,
        },
      },
    ]);
    expect(page.capturedErrors).toEqual([]);
  });

  it("saves the Short with the Bookmark tag when the icon of its Save toggle is clicked, in any UI language", async () => {
    renderCapturedShortsDom({ bookmarkAriaLabel: "Speichern" });
    const page = await setupShortsPage(LIKE_AND_BOOKMARK_ON);

    click("shorts-bookmark-btn", "yt-icon div");

    await vi.waitFor(() =>
      expect(page.statuses()).toEqual(["saving", "success"]),
    );
    expect(page.saveRequests).toEqual([
      receiptSave(LIKE_AND_BOOKMARK_ON.tagIds.bookmark),
    ]);
  });

  it("saves nothing for pressed Like and Save, Dislike, comments, Share and Remix", async () => {
    renderCapturedShortsDom({ likePressed: true, bookmarkPressed: true });
    const page = await setupShortsPage(LIKE_AND_BOOKMARK_ON);

    for (const button of document.querySelectorAll("button")) {
      button.click();
    }
    // YouTube unpresses Like on an unlike; the next Like click saves, and
    // its save must be the only one.
    document
      .getElementById("shorts-like-btn")!
      .setAttribute("aria-pressed", "false");
    click("shorts-like-btn");

    await vi.waitFor(() =>
      expect(page.statuses()).toEqual(["saving", "success"]),
    );
    expect(page.saveRequests).toEqual([
      receiptSave(LIKE_AND_BOOKMARK_ON.tagIds.like),
    ]);
  });

  it.each([
    { runtime: "extension", mobilePageBridge: false },
    { runtime: "mobile page bridge", mobilePageBridge: true },
  ])(
    "saves only the save types turned on in Settings ($runtime)",
    async ({ mobilePageBridge }) => {
      renderCapturedShortsDom();
      const page = await setupShortsPage(LIKE_OFF, { mobilePageBridge });

      // The Bookmark save after the ignored Like shows that the Like
      // click was handled.
      click("shorts-like-btn");
      click("shorts-bookmark-btn");

      await vi.waitFor(() =>
        expect(page.statuses()).toEqual(["saving", "success"]),
      );
      expect(page.saveRequests).toEqual([
        receiptSave(LIKE_OFF.tagIds.bookmark),
      ]);
      expect(page.capturedErrors).toEqual([]);
    },
  );

  it("opens the pricing page instead of reporting an error when the account is out of credits", async () => {
    renderCapturedShortsDom();
    const page = await setupShortsPage(LIKE_AND_BOOKMARK_ON);
    // What CloudFunctionsService throws for the function's error answer:
    // a 500 that keeps the credits error code.
    page.failSavesWith(
      Object.assign(
        new Error(
          "[CloudFunctionsService] save-content-entity failed (500 Internal Server Error): Internal server error",
        ),
        { errorCode: SAVE_INSUFFICIENT_CREDITS_ERROR_CODE },
      ),
    );

    click("shorts-like-btn");

    await vi.waitFor(() => expect(page.openedUrls).toHaveLength(1));
    const pricingUrl = new URL(page.openedUrls[0]!);
    expect(Object.fromEntries(pricingUrl.searchParams)).toEqual({
      pricing: "1",
      pricingHeaderTitle: "You're out of credits",
    });
    expect(page.statuses()).toEqual(["saving", "error"]);
    expect(page.capturedErrors).toEqual([]);
  });

  it("reports a failed save to the error system and shows the error", async () => {
    renderCapturedShortsDom();
    const page = await setupShortsPage(LIKE_AND_BOOKMARK_ON);
    const message =
      "[CloudFunctionsService] save-content-entity could not reach Memex. Check your internet connection and try again.";
    page.failSavesWith(new Error(message));

    click("shorts-bookmark-btn");

    await vi.waitFor(() => expect(page.capturedErrors).toHaveLength(1));
    expect(page.capturedErrors[0]).toMatchObject({
      type: "captureError",
      error: { message },
      options: { context: "cs-youtube-short-save", errorClass: "red" },
    });
    expect(page.statuses()).toEqual(["saving", "error"]);
    expect(page.openedUrls).toEqual([]);
  });

  it("reports a save once that fails after the script stops", async () => {
    renderCapturedShortsDom();
    const page = await setupShortsPage(LIKE_AND_BOOKMARK_ON);
    page.failSavesWith(new Error("offline"));

    click("shorts-bookmark-btn");
    await page.youtubeShorts.cleanup();

    await vi.waitFor(() => expect(page.capturedErrors).toHaveLength(1));
    expect(page.saveRequests).toHaveLength(1);
    expect(page.statuses()).toEqual(["saving", "error"]);
  });

  it("listens to clicks again only after a restart", async () => {
    renderCapturedShortsDom();
    const page = await setupShortsPage(LIKE_AND_BOOKMARK_ON);
    // YouTube can stop the click before it reaches the document.
    const stopClick = (event: Event) => event.stopPropagation();
    document.body.addEventListener("click", stopClick);
    onTestFinished(() => document.body.removeEventListener("click", stopClick));
    const stopped = page.youtubeShorts.cleanup();

    click("shorts-like-btn");

    await stopped;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(page.postgrest.requests).toEqual([]);
    expect(page.notifications).toEqual([]);

    await page.youtubeShorts.initialize();
    click("shorts-like-btn");
    await vi.waitFor(() =>
      expect(page.statuses()).toEqual(["saving", "success"]),
    );
  });
});

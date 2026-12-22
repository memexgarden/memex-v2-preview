// @vitest-environment happy-dom
import { createClient } from "@supabase/supabase-js";
import type { DetachedWindowAPI } from "happy-dom";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { SAVE_INSUFFICIENT_CREDITS_ERROR_CODE } from "@app/common/features/entitlements/types";
import type { CommonDatabase } from "@app/common/storage/database-client-types";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import type { ContentScriptRemoteInterface } from "@/content-script/types";
import { createPageInteractionsBackground } from "@/features/app-runtime/create-page-interactions-background";
import { setupMockChrome } from "@/features/app-runtime/mock-chrome";
import { AuthService } from "@/features/auth/services";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { ErrorHandlingBackgroundLogic } from "@/features/error-handling/logic/error-handling-background-logic";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-logic";
import { createPageScope } from "@/features/mobile-sidebar-page/page-bridge/page-scope";
import { createScopedSettingsModule } from "@/features/mobile-sidebar-page/page-bridge/scoped-settings-module";
import { SettingsBackgroundLogic } from "@/features/settings/logic/settings-background-logic";
import { ChromeExtensionManagementService } from "@/features/settings/services/chrome-extension-management-service";
import { SettingsLocalStorage } from "@/features/settings/storage/settings-local-storage";
import { createRpcClient, createRpcServer } from "@/features/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/transports/direct";
import type { OptionsScriptRemoteInterface } from "@/options-script/types";
import { setupBackgroundTestServices } from "@/services/background/tests";
import { setupContentScriptTestServices } from "@/services/content-script/tests";
import { createAppRuntimeConfig } from "@/services/shared/runtime-config";
import { setupStorage } from "@/storage";
import { createDatabaseService } from "@/storage/database-service";
import type { ExtUIEvent } from "@/ui-scripts/types";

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

// The icon markup is the one YouTube renders inside these buttons on the live
// page (2026-12-19), without the path data.
const ICON =
  '<div aria-hidden="true" class="ytSpecButtonShapeNextIcon"><yt-icon><span class="yt-icon-shape"><div><svg viewBox="0 0 24 24" aria-hidden="true" style="pointer-events: none;"><path></path></svg></div></span></yt-icon></div>';

// Captured from live signed-in https://www.youtube.com/shorts/qO_k1cFiMBM DOM.
function renderCapturedShortsDom(options?: {
  likePressed?: boolean;
  bookmarkPressed?: boolean;
  bookmarkAriaLabel?: string;
}) {
  const likePressed = options?.likePressed ? "true" : "false";
  const bookmarkPressed = options?.bookmarkPressed ? "true" : "false";
  const bookmarkLabel =
    options?.bookmarkAriaLabel ?? (options?.bookmarkPressed ? "Saved" : "Save");

  document.body.innerHTML = `
<ytd-shorts>
<ytd-reel-video-renderer id="reel-video-renderer">
<ytd-reel-player-overlay-renderer-cow>
<yt-reel-player-overlay-view-model>
<div class="ytReelPlayerOverlayViewModelActionsContainer">
<reel-action-bar-view-model class="ytwReelActionBarViewModelHost">
<like-button-view-model>
<toggle-button-view-model>
<button-view-model>
<label class="ytSpecButtonShapeWithLabelHost">
<button id="shorts-like-btn" aria-pressed="${likePressed}" aria-label="like this video along with 128 other people" aria-disabled="false">${ICON}</button>
<span>128</span>
</label>
</button-view-model>
</toggle-button-view-model>
</like-button-view-model>
<dislike-button-view-model>
<toggle-button-view-model>
<button aria-pressed="false" aria-label="Dislike this video">Dislike</button>
</toggle-button-view-model>
</dislike-button-view-model>
<button-view-model>
<button aria-label="View 1 comment">1</button>
</button-view-model>
<toggle-button-view-model>
<button-view-model>
<label class="ytSpecButtonShapeWithLabelHost">
<button id="shorts-bookmark-btn" aria-pressed="${bookmarkPressed}" aria-label="${bookmarkLabel}" aria-disabled="false">${ICON}</button>
<span>${bookmarkLabel}</span>
</label>
</button-view-model>
</toggle-button-view-model>
<button-view-model>
<button aria-label="Share">Share</button>
</button-view-model>
<button-view-model>
<button aria-label="Remix">Remix</button>
</button-view-model>
</reel-action-bar-view-model>
</div>
</yt-reel-player-overlay-view-model>
<ytd-comments>
<ytd-comment-engagement-bar>
<like-button-view-model>
<toggle-button-view-model>
<button aria-pressed="false" aria-label="Like this comment">Like comment</button>
</toggle-button-view-model>
</like-button-view-model>
</ytd-comment-engagement-bar>
</ytd-comments>
</ytd-reel-player-overlay-renderer-cow>
</ytd-reel-video-renderer>
</ytd-shorts>
    `;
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
  bgServices.auth = new (class extends AuthService {
    override getCurrentUser = async () => ({
      uid: account.userId,
      isAnonymous: false,
      email: null,
      displayName: null,
      photoURL: null,
      created_at: account.createdAt,
    });
  })({
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => API_URL,
  });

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
  const pageInteractions = createPageInteractionsBackground(deps);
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

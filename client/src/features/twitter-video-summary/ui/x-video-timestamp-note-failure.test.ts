// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://x.com/home"}
import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { MemexAuthClientService } from "@/features/auth/services/memex-auth-client-service";
import { attachMemexAuthClient } from "@/features/auth/utils/data-client-auth";
import type { MemexAuthSession } from "@/features/auth/types";
import { createInstanceAuthRequest } from "@/features/auth/utils/instance-api";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createPageInteractionsBackground } from "@/features/core/live/create-page-interactions-background";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { XVideoSummaryContentScriptLogic } from "./x-video-summary-content-script-logic";
import {
  buttons,
  createTestDeps,
  listening,
  post,
} from "./x-video-summary-content-script-logic-test-fixtures";

const API_URL = "http://127.0.0.1:54321";
const STORAGE_KEY = "x-video-timestamp-note";
const SERVER_ERROR = "The sign-in server is down";

afterEach(() => {
  document.body.innerHTML = "";
  window.sessionStorage.clear();
});

/** A stored sign-in whose access token the auth server must renew. */
function storeSession() {
  const session: MemexAuthSession = {
    user: { id: "reader", created_at: "2026-01-01T00:00:00Z" },
    access_token: crypto.randomUUID(),
    refresh_token: crypto.randomUUID(),
    expires_at: Math.floor(Date.now() / 1000) - 60,
    expires_in: 3600,
    token_type: "bearer",
  };
  window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

/** The real page background, Storage and auth client behind the browser ports. The auth server fails. */
function connectPageInteractions() {
  let isExtensionLost = false;
  const failWhenLost = () => {
    if (isExtensionLost) throw new Error("Extension context invalidated.");
  };
  const fetch = async (input: RequestInfo | URL) =>
    new Request(input).url.includes("/auth/")
      ? Response.json({ message: SERVER_ERROR }, { status: 500 })
      : Response.json([]);
  const db = createClient<CommonDatabase>(API_URL, "local-anon-key", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: crypto.randomUUID(),
    },
    global: { fetch },
  });
  attachMemexAuthClient(
    db,
    new MemexAuthClientService({
      request: createInstanceAuthRequest({
        getPublishableKey: () => "local-anon-key",
        getApiUrl: () => API_URL,
        fetch,
      }),
      storageKey: STORAGE_KEY,
      storage: window.sessionStorage,
      detectSessionInUrl: false,
      observeStorage: () => () => {},
      reportError: (error) => {
        throw error;
      },
    }),
  );
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: API_URL });
  const { getManifest } = webExtAPIs.runtime;
  webExtAPIs.runtime.getManifest = () => {
    failWhenLost();
    return getManifest();
  };
  installFakeChromeRuntime({ onBeforeConnect: failWhenLost });
  const server = new WebExtensionRpcTransport({});
  const client = new WebExtensionRpcTransport({});
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(server),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(server),
  };
  const services = setupBackgroundTestServices({
    webExtAPIs,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => API_URL,
    getFunctionsUrl: () => API_URL,
    ...rpc,
  });
  const background = createPageInteractionsBackground({
    webExtAPIs,
    services,
    storage: setupStorage({ database: createDatabaseService(db) }),
    annotationBackups: new GlobalUIStorage({
      storage: webExtAPIs.storage.local,
      locks: navigator.locks,
    }),
    ...rpc,
  });
  const unregister = createRpcServer(server, {
    pageInteractions: background,
  });
  onTestFinished(async () => {
    unregister();
    await background.cleanup();
    client.destroy();
    server.destroy();
    vi.unstubAllGlobals();
  });
  return {
    pageInteractions: createRpcClient<{
      pageInteractions: PageInteractionsBackgroundRemoteInterface;
    }>(client).pageInteractions,
    webExtension: services.webExtension,
    loseExtension: () => {
      isExtensionLost = true;
    },
  };
}

async function runVideoAction({
  action,
  isExtensionLost = false,
}: {
  action: "ask" | "timestamp";
  /** The extension was updated or removed while the tab stayed open. */
  isExtensionLost?: boolean;
}) {
  const { deps, events, emitted, reported } = createTestDeps();
  const { pageInteractions, webExtension, loseExtension } =
    connectPageInteractions();
  Object.assign(deps.bgModules, { pageInteractions });
  Object.assign(deps.services, { webExtension });
  await setupLogicTest({}, () => {
    const logic = new XVideoSummaryContentScriptLogic(deps);
    logic.attachEvents(events, {
      getUserId: () => "reader",
      getHighlightColor: () => undefined,
      cacheEntities: () => undefined,
    });
    logic.onErrorListenerReady(listening);
    return logic;
  });
  post(11);
  await vi.waitFor(() => expect(buttons()).toHaveLength(1));

  if (isExtensionLost) loseExtension();
  events.emit({
    type: "videoActionRequested",
    action,
    targetElement: buttons()[0],
    startTime: 0,
  } as unknown as ExtUIEvent);
  await vi.waitFor(() =>
    expect(emitted.at(-1)).toMatchObject({ type: "showError" }),
  );
  return { shown: emitted.at(-1), reported };
}

it("reports a video timestamp note that a server failure stops", async () => {
  storeSession();

  const { shown, reported } = await runVideoAction({ action: "timestamp" });

  expect(shown).toEqual({
    type: "showError",
    errorCategory: "red",
    message: "Could not add the video timestamp. Try again.",
  });
  expect(reported).toEqual([
    {
      type: "captureError",
      error: expect.objectContaining({ message: SERVER_ERROR }),
      options: {
        context: "twitter-video-summary:add-timestamp-note",
        errorClass: "red",
      },
    },
  ]);
});

it("asks for a sign-in and reports nothing when the session has ended", async () => {
  const { shown, reported } = await runVideoAction({ action: "timestamp" });

  expect(shown).toEqual({
    type: "showError",
    errorCategory: "red",
    message: "Sign in to Memex, then add the timestamp.",
  });
  expect(reported).toEqual([]);
});

it.each([
  { action: "ask", context: "resolve-tweet-entity" },
  { action: "timestamp", context: "add-timestamp-note" },
] as const)(
  "asks for a reload when $action fails in a tab without its extension",
  async ({ action, context }) => {
    storeSession();

    const { shown, reported } = await runVideoAction({
      action,
      isExtensionLost: true,
    });

    expect(shown).toEqual({
      type: "showError",
      errorCategory: "red",
      message: "Memex was updated or removed. Reload the page and try again.",
    });
    expect(reported).toEqual([
      {
        type: "captureError",
        error: expect.objectContaining({
          message:
            "Failed to connect to RPC target: Extension context invalidated.",
        }),
        options: {
          context: `twitter-video-summary:${context}`,
          errorClass: "red",
        },
      },
    ]);
  },
);

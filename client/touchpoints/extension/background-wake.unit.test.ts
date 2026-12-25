/** A page message starts the stopped service worker of the extension. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { createBrowserEvent } from "@/features/onboarding/logic/test-onboarding-background-logic";
import {
  HOSTED_ID,
  HOSTED_ORIGIN,
  LAB_ORIGIN,
  TEAM_ID,
  TEAM_ORIGIN,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
  endExtensionLocks,
} from "@/features/self-hosting/utils/extension/test-backend-profile-runtime";
import { sessionTokens } from "@/features/self-hosting/utils/extension/test-extension-browser";

// Only an extension build writes this file.
vi.mock("./generated-static-sync-token", () => ({
  extensionStaticSyncToken: "test",
}));

const EXCHANGE_URL = `${TEAM_ORIGIN}/api/auth/extension-pairing/exchange`;

let runtime: ReturnType<typeof createBackendProfileRuntime>;
let nonce: string;

/** The browser APIs that the whole service worker uses, beside its profiles. */
function addWorkerApis(): void {
  const { runtime: runtimeApi, tabs, storage } = chrome;
  Object.assign(chrome, {
    action: {
      onClicked: createBrowserEvent(),
      setBadgeText: async () => undefined,
      setTitle: async () => undefined,
    },
    alarms: {
      onAlarm: createBrowserEvent(),
      create: async () => undefined,
      clear: async () => true,
    },
    webNavigation: {
      onCompleted: createBrowserEvent(),
      onHistoryStateUpdated: createBrowserEvent(),
      onCommitted: createBrowserEvent(),
    },
  });
  const manifest = runtimeApi.getManifest();
  Object.assign(runtimeApi, {
    getManifest: () => ({
      ...manifest,
      content_security_policy: {
        extension_pages: "connect-src https: wss:",
      },
    }),
    onInstalled: createBrowserEvent(),
    onUpdateAvailable: createBrowserEvent(),
    onConnect: createBrowserEvent(),
  });
  Object.assign(tabs, {
    query: async () => [],
    onActivated: createBrowserEvent(),
    onUpdated: createBrowserEvent(),
    onRemoved: createBrowserEvent(),
  });
  Object.assign(storage, { onChanged: createBrowserEvent() });
  vi.stubGlobal("self", new EventTarget());
}

/** Runs the first turn of the worker. The profile store answers later. */
async function wakeWorker() {
  runtime.browser.stopWorker();
  addWorkerApis();
  vi.stubEnv("VITE_MEMEX_PUBLIC_ORIGIN", HOSTED_ORIGIN);
  const readStorage = chrome.storage.local.get.bind(chrome.storage.local);
  const answer = Promise.withResolvers<void>();
  vi.spyOn(chrome.storage.local, "get").mockImplementation((async (
    key: string,
  ) => {
    await answer.promise;
    return readStorage(key);
  }) as never);
  vi.resetModules();
  await import("./background");
  return answer;
}

const pair = (sender: Record<string, unknown> = {}) =>
  runtime.pair({ origin: TEAM_ORIGIN, instanceId: TEAM_ID, nonce }, sender);

beforeEach(async () => {
  runtime = createBackendProfileRuntime();
  runtime.addServer(TEAM_ORIGIN, TEAM_ID);
  runtime.startBackground();
  await runtime.command({ action: "add", origin: TEAM_ORIGIN });
  // The sign-in of a server that is not active starts no account loading.
  await runtime.command({ action: "switch", profileId: HOSTED_ID });
  nonce = await runtime.beginPairing(TEAM_ID);
  const serve = fetch;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
    input === EXCHANGE_URL
      ? Response.json(sessionTokens("account"))
      : serve(input, init),
  );
}, 60_000);

afterEach(async () => {
  await endExtensionLocks();
  vi.restoreAllMocks();
  disposeBackendProfileRuntime();
});

it("answers the pairing message that wakes it", async () => {
  const profileStore = await wakeWorker();
  const answer = pair();
  profileStore.resolve();

  expect(await answer).toEqual({ status: "success" });
  expect(runtime.signedInAccount(TEAM_ORIGIN, TEAM_ID)).toBe("account");
}, 60_000);

it.each([
  [
    "a frame",
    { frameId: 3 },
    "Pairing must come from the Memex content bridge",
  ],
  [
    "another extension",
    { id: "other" },
    "Pairing must come from the Memex content bridge",
  ],
  [
    "another origin",
    { url: `${LAB_ORIGIN}/auth/extension-pairing` },
    "This sign-in page is no longer valid. Select Sign in again on the Memex servers page.",
  ],
])(
  "refuses a pairing message from %s that wakes it",
  async (_name, sender, message) => {
    const profileStore = await wakeWorker();
    const answer = pair(sender);
    profileStore.resolve();

    expect(await answer).toEqual({ status: "error", message });
    expect(runtime.signedInAccount(TEAM_ORIGIN, TEAM_ID)).toBeUndefined();
  },
  60_000,
);

it("answers the settings page and opens it from the menu", async () => {
  const profileStore = await wakeWorker();
  const { browser } = runtime;
  browser.clickMenu("memex-backend-profile-settings");
  const list = runtime.command({ action: "list" });
  const notice = browser.send(
    { type: "MEMEX_SERVER_UPDATE_NOTICE", action: "status" },
    { id: "other" },
  );
  profileStore.resolve();

  expect(await list).toMatchObject({
    ok: true,
    store: { activeProfileId: HOSTED_ID },
  });
  expect(await notice).toEqual({
    ok: false,
    error: "Server update notices come from Memex only",
  });
  expect(browser.openedTabs.at(-1)).toMatch(/options\.html#instances$/);
}, 60_000);

it("tells the page that the extension could not start", async () => {
  await withExpectedConsoleCalls({
    expectations: [
      {
        method: "error",
        messageIncludes: "Failed to initialize background script",
      },
    ],
    run: async () => {
      const profileStore = await wakeWorker();
      const answer = pair();
      profileStore.reject(new Error("Storage is broken"));

      expect(await answer).toEqual({
        status: "error",
        message:
          "The Memex extension could not start. Reload it and try again.",
      });
    },
  });
}, 60_000);

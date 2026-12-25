/** A page message starts the stopped service worker of the extension. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import { MEMEX_LATEX_RENDER_REQUEST } from "@/features/core/utils/latex-renderer/extension-messages";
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
import {
  EXTENSION_ID,
  sessionTokens,
} from "@/features/self-hosting/utils/extension/test-extension-browser";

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
async function wakeWorker({
  onFirstRead,
}: {
  /** Runs at the first async step of the start. */
  onFirstRead?: () => void;
} = {}) {
  runtime.browser.stopWorker();
  addWorkerApis();
  vi.stubEnv("VITE_MEMEX_PUBLIC_ORIGIN", HOSTED_ORIGIN);
  const readStorage = chrome.storage.local.get.bind(chrome.storage.local);
  const answer = Promise.withResolvers<void>();
  vi.spyOn(chrome.storage.local, "get").mockImplementation((async (
    key: string,
  ) => {
    onFirstRead?.();
    onFirstRead = undefined;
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
  await vi.waitFor(() =>
    expect(browser.openedTabs.at(-1)).toMatch(/options\.html#instances$/),
  );
}, 60_000);

it("listens to all messages of its first turn before the first async step", async () => {
  const page = {
    id: EXTENSION_ID,
    frameId: 0,
    url: `${TEAM_ORIGIN}/dashboard`,
  };
  let answers: Promise<unknown>[] = [];
  const profileStore = await wakeWorker({
    onFirstRead: () => {
      answers = [
        pair(),
        runtime.command({ action: "list" }),
        runtime.browser.send(
          { type: MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE },
          page,
        ),
        runtime.browser.send({ type: MEMEX_LATEX_RENDER_REQUEST }, page),
      ];
    },
  });
  profileStore.resolve();

  expect(await Promise.all(answers)).toEqual([
    { status: "success" },
    expect.objectContaining({ ok: true }),
    { isConfiguredInstance: true },
    expect.objectContaining({ type: "MEMEX_LATEX_RENDER_ERROR" }),
  ]);
}, 60_000);

it("starts its modules in order and does not wait for persistent storage", async () => {
  const steps: string[] = [];
  vi.stubGlobal("navigator", {
    locks: navigator.locks,
    storage: {
      persist: () => {
        steps.push("ask for persistent storage");
        return new Promise(() => undefined);
      },
    },
  });
  const profileStore = await wakeWorker({
    onFirstRead: () => steps.push("read the profile"),
  });
  const addMenuListener = vi.spyOn(chrome.contextMenus, "create");
  addMenuListener.mockImplementation((({ id }: { id: string }) =>
    steps.push(`add the menu ${id}`)) as never);
  vi.spyOn(self, "addEventListener").mockImplementation((type) => {
    steps.push(`listen to ${type}`);
  });
  vi.spyOn(chrome.tabs.onActivated, "addListener").mockImplementation(() => {
    steps.push("start the onboarding module");
  });
  profileStore.resolve();

  await vi.waitFor(() =>
    expect(steps).toEqual([
      "read the profile",
      "add the menu memex-backend-profile-settings",
      "ask for persistent storage",
      "listen to error",
      "listen to unhandledrejection",
      "start the onboarding module",
    ]),
  );
}, 60_000);

it.each([
  ["the profile store", () => undefined, new Error("Storage is broken")],
  [
    "a later step",
    () =>
      vi.spyOn(chrome.contextMenus, "remove").mockImplementation(() => {
        throw new Error("Menus are broken");
      }),
    null,
  ],
])(
  "tells the page that the start failed at %s",
  async (_name, breakStep, storeError) => {
    await withExpectedConsoleCalls({
      expectations: [
        {
          method: "error",
          messageIncludes: "Failed to initialize background script",
          maxCalls: 1,
        },
      ],
      run: async () => {
        const profileStore = await wakeWorker();
        breakStep();
        const answer = pair();
        if (storeError) profileStore.reject(storeError);
        else profileStore.resolve();

        expect(await answer).toEqual({
          status: "error",
          message:
            "The Memex extension could not start. Reload it and try again.",
        });
      },
    });
  },
  60_000,
);

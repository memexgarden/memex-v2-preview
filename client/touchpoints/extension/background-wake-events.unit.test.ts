/** An event of a tab, a page or the browser starts the stopped service worker. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { MEMEX_EXTENSION_COMMANDS } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import { KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE } from "@/features/kindle-import/utils/messages";
import type { createBrowserEvent } from "@/features/onboarding/logic/test-onboarding-background-logic";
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
import { EXTENSION_ID } from "@/features/self-hosting/utils/extension/test-extension-browser";
import { MEMEX_BLOCKED_UPDATE_STORAGE_KEY } from "@/features/self-hosting/utils/extension/compatibility-signal";
import { wakeBackground } from "./test-background-worker";
import { createTestPages } from "./test-pages";

// The first load of the whole service worker takes long.
vi.setConfig({ testTimeout: 120_000 });

// Only an extension build writes this file.
vi.mock("./generated-static-sync-token", () => ({
  extensionStaticSyncToken: "test",
}));

const captureException = vi.hoisted(() => vi.fn());
vi.mock("@/features/error-handling/utils/sentry-client", () => ({
  createBackgroundSentryClient: () => ({ captureException }),
}));

const TAB = 7;
const FAILED_START =
  "The Memex extension could not start. Reload it and try again.";
const STALE = "The page or the account changed. Try again.";
const SESSION_KEY = `memex-auth:${HOSTED_ID}:${HOSTED_ORIGIN}`;
const { openPageWithSidebar, kindleImportForceSync, substackImportStart } =
  MEMEX_EXTENSION_COMMANDS;

let pages: ReturnType<typeof createTestPages>;
let runtime: ReturnType<typeof createBackendProfileRuntime>;

const wakeWorker = () => wakeBackground(runtime.browser, { pages });
const emit = (event: unknown, ...args: unknown[]) =>
  void (event as ReturnType<typeof createBrowserEvent>).emit(...args);

/** Waits until the start has loaded its modules and the held events have acted. */
async function settle(): Promise<void> {
  for (let step = 0; step < 4; step += 1) {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(1_000);
  }
}

function openPage(url: string, documentId = "first", hasScript = true) {
  pages.open.set(TAB, { url, documentId, hasScript });
}

/** A message of the content script of the open page. */
function sendFromPage(message: object, sender: object = {}) {
  const { url, documentId } = pages.open.get(TAB)!;
  return runtime.browser.send(message, {
    id: EXTENSION_ID,
    frameId: 0,
    tab: { id: TAB, windowId: 1 },
    url,
    documentId,
    ...sender,
  } as chrome.runtime.MessageSender);
}

/** The accounts of these tests exist only in the stored session. */
const withUnknownAccounts = (run: () => Promise<void>) =>
  withExpectedConsoleCalls({
    expectations: [
      {
        method: "error",
        messageIncludes: "Failed to",
        minCalls: 0,
      },
    ],
    run,
  });

/** The service worker reads one account, and then another account signs in. */
async function changeAccountInStart() {
  await runtime.signInThroughLink(HOSTED_ORIGIN, HOSTED_ID, "account-b");
  const other = runtime.browser.stored(SESSION_KEY);
  await runtime.signInThroughLink(HOSTED_ORIGIN, HOSTED_ID, "account-a");
  const profileStore = await wakeWorker();
  const read = chrome.storage.local.get.bind(chrome.storage.local);
  Object.assign(chrome.storage.local, {
    get: async (key: string) => {
      const value = await read(key);
      if (key === SESSION_KEY) runtime.browser.store(SESSION_KEY, other);
      return value;
    },
  });
  return profileStore;
}

/** One RPC call of a page, with all answers that it gets. */
function callWorker(moduleName: string, methodName: string) {
  const port = pages.connect(undefined, { name: "rpc-call:1" });
  const answers: unknown[] = [];
  port.onMessage.addListener((answer) => void answers.push(answer));
  port.postMessage({
    type: "RPC_REQUEST",
    id: "1",
    moduleName,
    methodName,
    args: [{}],
  });
  return { port, answers };
}

const withFailedStart = (run: () => Promise<void>) =>
  withExpectedConsoleCalls({
    expectations: [
      {
        method: "error",
        messageIncludes: "Failed to initialize background script",
        maxCalls: 1,
      },
    ],
    run,
  });

beforeEach(async () => {
  pages = createTestPages({ callingTabId: TAB });
  runtime = createBackendProfileRuntime();
  runtime.addServer(HOSTED_ORIGIN, HOSTED_ID);
  openPage(`${HOSTED_ORIGIN}/dashboard`);
}, 60_000);

afterEach(async () => {
  await endExtensionLocks();
  vi.restoreAllMocks();
  captureException.mockReset();
  disposeBackendProfileRuntime();
});

it("installs the extension update that wakes it", async () => {
  runtime.addServer(TEAM_ORIGIN, TEAM_ID);
  runtime.startBackground();
  await runtime.command({ action: "add", origin: TEAM_ORIGIN });
  // Adding a server reloads the extension soon after.
  await vi.advanceTimersByTimeAsync(1_000);
  runtime.browser.reload.mockClear();
  openPage("https://example.com/");
  // A check that ends first can find that the server needs no update.
  vi.stubGlobal("fetch", () => new Promise(() => undefined));
  runtime.browser.store(MEMEX_BLOCKED_UPDATE_STORAGE_KEY, true);
  const profileStore = await wakeWorker();
  emit(chrome.runtime.onUpdateAvailable, { version: "9.0.0" });
  profileStore.resolve();
  await settle();

  expect(pages.callsOf("unload")).toEqual([
    [{ newVersion: "9.0.0", canReinject: true }],
  ]);
  expect(
    runtime.browser.stored(MEMEX_BLOCKED_UPDATE_STORAGE_KEY),
  ).toBeUndefined();
  // Both listeners reload the extension: the one of the server and this one.
  expect(runtime.browser.reload).toHaveBeenCalledTimes(2);
});

it("answers the RPC call that wakes it one time", async () => {
  const profileStore = await wakeWorker();
  const { answers } = callWorker("onboarding", "getTabId");
  profileStore.resolve();
  await settle();

  expect(answers).toEqual([{ type: "RPC_RESPONSE", id: "1", result: TAB }]);
});

it("does not run the RPC call of a page that closed during the start", async () => {
  const profileStore = await wakeWorker();
  const { port, answers } = callWorker("onboarding", "openOptionsPage");
  await Promise.resolve();
  port.disconnect();
  profileStore.resolve();
  await settle();

  expect(answers).toEqual([]);
  expect(runtime.browser.openedTabs).toEqual([]);
});

it("does not run an RPC call for another account", async () => {
  await withUnknownAccounts(async () => {
    const profileStore = await changeAccountInStart();
    const { answers } = callWorker("onboarding", "openOptionsPage");
    profileStore.resolve();
    await settle();

    expect(answers).toEqual([
      expect.objectContaining({
        error: expect.objectContaining({ errorCode: "ACCOUNT_CHANGED" }),
      }),
    ]);
    expect(runtime.browser.openedTabs).toEqual([]);
  });
});

it("reports the error of a page that wakes it", async () => {
  vi.stubEnv("MODE", "production");
  vi.stubEnv("VITE_SENTRY_DSN", "https://key@errors.example/1");
  const profileStore = await wakeWorker();
  void sendFromPage({
    type: "RPC_EVENT",
    moduleName: "errorHandling",
    event: "event",
    args: [
      {
        type: "captureError",
        error: new Error("The page is broken"),
        options: {},
      },
    ],
  });
  profileStore.resolve();
  await settle();

  expect(captureException).toHaveBeenCalledWith(
    new Error("The page is broken"),
    expect.anything(),
  );
});

it("opens the page of a command that wakes it", async () => {
  const profileStore = await wakeWorker();
  // The new tab gets the first ID.
  pages.open.set(1, { url: "", documentId: "new", hasScript: true });
  const answer = sendFromPage({
    type: openPageWithSidebar,
    url: "https://example.com/",
  });
  profileStore.resolve();

  expect(await answer).toEqual({ status: "success" });
  expect(runtime.browser.openedTabs).toEqual(["https://example.com/"]);
});

it.each([kindleImportForceSync, substackImportStart])(
  "gives the module's answer to a %s message that wakes it",
  async (type) => {
    const profileStore = await wakeWorker();
    const answer = sendFromPage({ type, url: "https://example.com/" });
    profileStore.resolve();

    expect(await answer).toEqual({
      status: "error",
      message: expect.not.stringMatching(FAILED_START),
    });
    expect(await answer).not.toMatchObject({ message: STALE });
  },
);

it("tells the page that wakes it that it is in a popup", async () => {
  const profileStore = await wakeWorker();
  const answer = sendFromPage({
    type: KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE,
  });
  profileStore.resolve();

  expect(await answer).toEqual({ isPopup: true });
});

it.each([
  ["a frame", { frameId: 3 }],
  ["another extension", { id: "other" }],
  ["another origin", { url: `${LAB_ORIGIN}/`, origin: LAB_ORIGIN }],
])("refuses the commands of %s that wake it", async (_name, sender) => {
  const profileStore = await wakeWorker();
  const answers = [
    openPageWithSidebar,
    kindleImportForceSync,
    substackImportStart,
  ].map((type) => sendFromPage({ type, url: "https://example.com/" }, sender));
  profileStore.resolve();

  expect(await Promise.all(answers)).toEqual(
    answers.map(() => ({
      status: "error",
      message: "Sender is not a configured Memex instance",
    })),
  );
  expect(runtime.browser.openedTabs).toEqual([]);
});

it.each([
  ["closed", () => pages.open.delete(TAB)],
  [
    "opened another page",
    () => openPage(`${HOSTED_ORIGIN}/dashboard`, "second"),
  ],
])(
  "does not run the command of a tab that %s during the start",
  async (_name, change) => {
    const profileStore = await wakeWorker();
    const answer = sendFromPage({
      type: openPageWithSidebar,
      url: "https://example.com/",
    });
    change();
    profileStore.resolve();

    expect(await answer).toEqual({ status: "error", message: STALE });
    expect(runtime.browser.openedTabs).toEqual([]);
  },
);

it("does not run a command for another account", async () => {
  await withUnknownAccounts(async () => {
    const profileStore = await changeAccountInStart();
    const answer = sendFromPage({
      type: openPageWithSidebar,
      url: "https://example.com/",
    });
    profileStore.resolve();

    expect(await answer).toEqual({ status: "error", message: STALE });
    expect(runtime.browser.openedTabs).toEqual([]);
    await settle();
  });
});

it("answers messages and RPC calls when the start fails", async () => {
  await withFailedStart(async () => {
    const profileStore = await wakeWorker();
    const messages = [
      sendFromPage({ type: openPageWithSidebar }),
      sendFromPage({ type: KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE }),
    ];
    const { answers } = callWorker("onboarding", "getTabId");
    profileStore.reject(new Error("Storage is broken"));

    expect(await Promise.all(messages)).toEqual([
      { status: "error", message: FAILED_START },
      { isPopup: false },
    ]);
    await vi.waitFor(() =>
      expect(answers).toEqual([
        expect.objectContaining({
          error: expect.objectContaining({ message: FAILED_START }),
        }),
      ]),
    );
  });
});

const historyChange = (url: string) =>
  emit(chrome.webNavigation.onHistoryStateUpdated, {
    tabId: TAB,
    frameId: 0,
    documentId: "first",
    url,
  });
const tabChange = (changeInfo: object, url: string) =>
  emit(chrome.tabs.onUpdated, TAB, changeInfo, { id: TAB, url });

it.each([
  ["the history", historyChange],
  ["the tab", (url: string) => tabChange({ url }, url)],
])(
  "tells the page about its new URL when %s wakes it",
  async (_name, change) => {
    const url = "https://web.telegram.org/a/#42";
    openPage(url);
    const profileStore = await wakeWorker();
    change(url);
    profileStore.resolve();
    await settle();

    expect(pages.callsOf("handleUrlChanged")).toEqual([
      [{ url, wasSPAUpdate: true }],
    ]);
  },
);

it.each([
  ["the history", historyChange],
  ["the tab", (url: string) => tabChange({ url }, url)],
])(
  "ignores %s of a page that the tab left during the start",
  async (_name, change) => {
    openPage("https://example.com/old");
    const profileStore = await wakeWorker();
    change("https://example.com/old");
    openPage("https://example.com/new", "second");
    profileStore.resolve();
    await settle();

    expect(pages.callsOf("handleUrlChanged")).toEqual([]);
  },
);

it("knows the page load that wakes it, so it is no change of the page", async () => {
  const url = "https://example.com/";
  openPage(url);
  const profileStore = await wakeWorker();
  emit(chrome.webNavigation.onCommitted, { tabId: TAB, frameId: 0, url });
  profileStore.resolve();
  await settle();
  tabChange({ url }, url);
  await settle();

  expect(pages.callsOf("handleUrlChanged")).toEqual([]);
});

it("injects the missing script into the page load that wakes it", async () => {
  const url = "https://example.com/";
  openPage(url, "first", false);
  const profileStore = await wakeWorker();
  tabChange({ status: "complete" }, url);
  profileStore.resolve();
  await settle();

  expect(pages.injectedTabs).toEqual([TAB]);
});

it("leaves a page that opened during the start to its own load event", async () => {
  openPage("https://example.com/old", "first", false);
  const profileStore = await wakeWorker();
  tabChange({ status: "complete" }, "https://example.com/old");
  openPage("https://example.com/new", "second", false);
  profileStore.resolve();
  await settle();

  expect(pages.injectedTabs).toEqual([]);
});

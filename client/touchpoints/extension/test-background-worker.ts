/**
 * Starts the real service worker of the extension on the fake browser. A test
 * that uses it must mock `./generated-static-sync-token`, which only an
 * extension build writes.
 */
import { vi } from "vitest";
import { createBrowserEvent } from "@/features/onboarding/logic/test-onboarding-background-logic";
import { HOSTED_ORIGIN } from "@/features/self-hosting/utils/extension/test-backend-profile-runtime";
import type { createTestPages } from "./test-pages";
import type { installExtensionBrowser } from "@/features/self-hosting/utils/extension/test-extension-browser";

/** The browser APIs that the whole service worker uses, beside its profiles. */
function addWorkerApis(): void {
  const { runtime: runtimeApi, tabs, storage, contextMenus } = chrome;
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
    query: async (_query: unknown, onResult?: (tabs: never[]) => void) => {
      onResult?.([]);
      return [];
    },
    onActivated: createBrowserEvent(),
    onUpdated: createBrowserEvent(),
    onRemoved: createBrowserEvent(),
  });
  Object.assign(contextMenus, { removeAll: (done: () => void) => done() });
  Object.assign(storage, { onChanged: createBrowserEvent() });
  vi.stubGlobal("self", new EventTarget());
}

/** Runs the first turn of the worker. The profile store answers later. */
export async function wakeBackground(
  browser: ReturnType<typeof installExtensionBrowser>,
  {
    onFirstRead,
    pages,
  }: {
    /** Runs at the first async step of the start. */
    onFirstRead?: () => void;
    /** The open tabs, for a test of the events of a tab. */
    pages?: ReturnType<typeof createTestPages>;
  } = {},
) {
  browser.stopWorker();
  addWorkerApis();
  pages?.install();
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

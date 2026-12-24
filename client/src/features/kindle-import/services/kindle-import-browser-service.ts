import type { WakeEvents } from "@/features/web-extension-api/utils/wake-event";
import {
  KINDLE_IMPORT_NOTEBOOK_DOM_REQUEST_MESSAGE_TYPE,
  type KindleImportNotebookDomResponse,
} from "../utils/messages";
import type {
  KindleImportBrowserServiceInterface,
  NotebookDomRequest,
  RuntimeMessageListener,
} from "./types";

const POPUP_LOAD_TIMEOUT_MS = 45000;

export class KindleImportBrowserService implements KindleImportBrowserServiceInterface {
  constructor(
    private readonly deps: {
      webExtAPIs: typeof chrome;
      alarmEvent?: WakeEvents["alarm"];
    },
  ) {}

  onAlarm(name: string, listener: () => void): () => void {
    const event = this.deps.alarmEvent ?? this.deps.webExtAPIs.alarms?.onAlarm;
    const onAlarm = (alarm: chrome.alarms.Alarm) => {
      if (alarm.name === name) {
        listener();
      }
    };
    event?.addListener(onAlarm);
    return () => event?.removeListener(onAlarm);
  }

  onRuntimeMessage(listener: RuntimeMessageListener): () => void {
    const event = this.deps.webExtAPIs.runtime.onMessage;
    event?.addListener(listener);
    return () => event?.removeListener(listener);
  }

  getRuntimeId(): string {
    return this.deps.webExtAPIs.runtime.id;
  }

  canScheduleAlarm(): boolean {
    return Boolean(this.deps.webExtAPIs.alarms?.create);
  }

  async hasAlarm(name: string): Promise<boolean> {
    return Boolean(await this.deps.webExtAPIs.alarms?.get?.(name));
  }

  async clearAlarm(name: string): Promise<void> {
    await this.deps.webExtAPIs.alarms.clear?.(name);
  }

  scheduleAlarm({
    name,
    periodInMinutes,
  }: {
    name: string;
    periodInMinutes: number;
  }): void {
    this.deps.webExtAPIs.alarms.create(name, {
      delayInMinutes: periodInMinutes,
      periodInMinutes,
    });
  }

  readWindowIsPopup({
    windowId,
    onResult,
  }: {
    windowId: number | undefined;
    onResult(isPopup: boolean): void;
  }): boolean {
    if (windowId == null || !this.deps.webExtAPIs.windows?.get) {
      return false;
    }

    this.deps.webExtAPIs.windows.get(
      windowId,
      {},
      (windowObject: chrome.windows.Window) => {
        const lastError = this.deps.webExtAPIs.runtime.lastError;
        if (lastError) {
          onResult(false);
          return;
        }

        onResult(windowObject?.type === "popup");
      },
    );
    return true;
  }

  async createLoginTab(url: string): Promise<void> {
    if (!this.deps.webExtAPIs.tabs?.create) {
      throw new Error("Kindle login tab could not be opened");
    }

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (tab?: chrome.tabs.Tab) => {
        if (settled) {
          return;
        }
        settled = true;
        const lastError = this.deps.webExtAPIs.runtime.lastError;
        if (lastError) {
          reject(new Error(lastError.message));
          return;
        }
        if (!tab?.id) {
          reject(new Error("Kindle login tab could not be opened"));
          return;
        }
        resolve();
      };
      const maybePromise = this.deps.webExtAPIs.tabs!.create(
        { url, active: true },
        finish,
      ) as Promise<chrome.tabs.Tab> | undefined;
      void maybePromise?.then(finish, reject);
    });
  }

  canUsePopupDomSync(): boolean {
    const windowsApi = this.deps.webExtAPIs.windows as
      Partial<typeof chrome.windows> | undefined;
    const tabsApi = this.deps.webExtAPIs.tabs as
      Partial<typeof chrome.tabs> | undefined;
    return Boolean(
      windowsApi?.create &&
      windowsApi?.remove &&
      tabsApi?.get &&
      tabsApi?.update &&
      tabsApi?.sendMessage,
    );
  }

  async createSyncPopup(url: string): Promise<{
    windowId: number;
    tabId: number;
  }> {
    const originalWindowId = await this.getLastFocusedWindowId();
    const popup = await new Promise<{
      windowId: number;
      tabId: number;
    }>((resolve, reject) => {
      let settled = false;
      const finish = (windowObject?: chrome.windows.Window) => {
        if (settled) {
          return;
        }
        settled = true;
        const lastError = this.deps.webExtAPIs.runtime.lastError;
        if (lastError) {
          reject(new Error(lastError.message));
          return;
        }
        const tab = windowObject?.tabs?.[0];
        if (!windowObject?.id || !tab?.id) {
          reject(new Error("Kindle sync popup could not be opened"));
          return;
        }
        resolve({ windowId: windowObject.id, tabId: tab.id });
      };
      const maybePromise = this.deps.webExtAPIs.windows!.create(
        {
          url,
          type: "popup",
          focused: false,
          width: 520,
          height: 720,
        },
        finish,
      ) as Promise<chrome.windows.Window> | undefined;
      void maybePromise?.then(finish, reject);
    });
    await this.refocusWindow(originalWindowId, popup.windowId);
    return popup;
  }

  async closeSyncPopup(windowId: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const finish = () => resolve();
      const maybePromise = this.deps.webExtAPIs.windows!.remove(
        windowId,
        finish,
      ) as Promise<void> | undefined;
      void maybePromise?.then(finish, finish);
    });
  }

  private async getLastFocusedWindowId(): Promise<number | null> {
    const getLastFocused = this.deps.webExtAPIs.windows?.getLastFocused;
    if (!getLastFocused) {
      return null;
    }

    return new Promise((resolve) => {
      const finish = (windowObject?: chrome.windows.Window) => {
        const lastError = this.deps.webExtAPIs.runtime.lastError;
        if (lastError) {
          resolve(null);
          return;
        }
        resolve(windowObject?.id ?? null);
      };
      const maybePromise = getLastFocused({ populate: false }, finish) as
        Promise<chrome.windows.Window> | undefined;
      void maybePromise?.then(finish, () => resolve(null));
    });
  }

  private async refocusWindow(
    windowId: number | null,
    popupWindowId: number,
  ): Promise<void> {
    if (
      windowId == null ||
      windowId === popupWindowId ||
      !this.deps.webExtAPIs.windows?.update
    ) {
      return;
    }

    await new Promise<void>((resolve) => {
      const maybePromise = this.deps.webExtAPIs.windows!.update(
        windowId,
        { focused: true },
        () => resolve(),
      ) as Promise<chrome.windows.Window> | undefined;
      void maybePromise?.then(
        () => resolve(),
        () => resolve(),
      );
    });
  }

  private async getTab(tabId: number): Promise<chrome.tabs.Tab> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (tab?: chrome.tabs.Tab) => {
        if (settled) {
          return;
        }
        settled = true;
        const lastError = this.deps.webExtAPIs.runtime.lastError;
        if (lastError) {
          reject(new Error(lastError.message));
          return;
        }
        if (!tab) {
          reject(new Error("Kindle sync tab could not be found"));
          return;
        }
        resolve(tab);
      };
      const maybePromise = this.deps.webExtAPIs.tabs!.get(tabId, finish) as
        Promise<chrome.tabs.Tab> | undefined;
      void maybePromise?.then(finish, reject);
    });
  }

  async waitForTabComplete(tabId: number): Promise<void> {
    const currentTab = await this.getTab(tabId);
    if (currentTab.status === "complete") {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error("Kindle sync popup timed out while loading"));
      }, POPUP_LOAD_TIMEOUT_MS);
      const cleanup = () => {
        clearTimeout(timeout);
        this.deps.webExtAPIs.tabs!.onUpdated?.removeListener(listener);
      };
      const listener = (
        updatedTabId: number,
        changeInfo: { status?: string },
      ) => {
        if (updatedTabId !== tabId || changeInfo.status !== "complete") {
          return;
        }
        cleanup();
        resolve();
      };
      this.deps.webExtAPIs.tabs!.onUpdated?.addListener(listener);
    });
  }

  async navigateSyncPopupTab({
    tabId,
    url,
  }: {
    tabId: number;
    url: string;
  }): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        const lastError = this.deps.webExtAPIs.runtime.lastError;
        if (lastError) {
          reject(new Error(lastError.message));
          return;
        }
        resolve();
      };
      const maybePromise = this.deps.webExtAPIs.tabs!.update(
        tabId,
        { url, active: false },
        finish,
      ) as Promise<chrome.tabs.Tab> | undefined;
      void maybePromise?.then(() => finish(), reject);
    });
    await this.waitForTabComplete(tabId);
  }

  sendNotebookDomRequest(
    params: NotebookDomRequest,
  ): Promise<KindleImportNotebookDomResponse> {
    return new Promise((resolve, reject) => {
      this.deps.webExtAPIs.tabs.sendMessage(
        params.tabId,
        {
          type: KINDLE_IMPORT_NOTEBOOK_DOM_REQUEST_MESSAGE_TYPE,
          marketplaceDomain: params.marketplaceDomain,
          since: params.since,
        },
        undefined,
        (message?: KindleImportNotebookDomResponse) => {
          const runtimeError = this.deps.webExtAPIs.runtime.lastError;
          if (runtimeError) {
            reject(new Error(runtimeError.message));
            return;
          }
          if (!message) {
            reject(new Error("Kindle Notebook content script did not respond"));
            return;
          }
          resolve(message);
        },
      );
    });
  }
}

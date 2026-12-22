import type {
  AuthBrowserTabMethod,
  AuthBrowserWindow,
  AuthExtensionBrowserServiceInterface,
} from "./types";

export class AuthExtensionBrowserService implements AuthExtensionBrowserServiceInterface {
  constructor(
    private readonly deps: {
      browser: typeof chrome;
      ensureOffscreenRuntime: () => Promise<void>;
    },
  ) {}

  ensureOffscreenRuntime(): Promise<void> {
    return this.deps.ensureOffscreenRuntime();
  }

  hasTabs(): boolean {
    return Boolean(this.deps.browser.tabs);
  }

  hasTabMethod(method: AuthBrowserTabMethod): boolean {
    return Boolean(this.deps.browser.tabs[method]);
  }

  createTab(params: { url: string; active?: boolean }) {
    return this.deps.browser.tabs.create(params);
  }

  queryTabs() {
    return this.deps.browser.tabs.query({});
  }

  getTab(tabId: number) {
    return this.deps.browser.tabs.get(tabId);
  }

  updateTab(tabId: number, params: { url?: string; active?: boolean }) {
    return this.deps.browser.tabs.update(tabId, params);
  }

  removeTab(tabId: number) {
    return this.deps.browser.tabs.remove(tabId);
  }

  hasWindowUpdate(): boolean {
    return Boolean(this.deps.browser.windows?.update);
  }

  updateWindow(
    windowId: number,
    params: { focused: boolean; drawAttention?: boolean },
  ) {
    return this.deps.browser.windows.update(windowId, params);
  }

  hasWindowOpenedEvent(): boolean {
    return Boolean(this.deps.browser.windows?.onCreated);
  }

  addWindowOpenedListener(listener: (window: AuthBrowserWindow) => void): void {
    this.deps.browser.windows.onCreated.addListener(listener);
  }

  removeWindowOpenedListener(
    listener: (window: AuthBrowserWindow) => void,
  ): void {
    const windows = this.deps.browser.windows;
    if (windows) {
      // chrome-types uses the addListener signature as the callback type.
      const onCreated = windows.onCreated as typeof windows.onCreated &
        Pick<chrome.events.Event<typeof listener>, "removeListener">;
      onCreated.removeListener(listener);
    }
  }

  hasCompletedNavigationEvent(): boolean {
    return Boolean(this.deps.browser.webNavigation?.onCompleted);
  }
}

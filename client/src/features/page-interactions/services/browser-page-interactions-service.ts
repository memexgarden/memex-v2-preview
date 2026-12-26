import type {
  PageInteractionsBrowserServiceInterface,
  PageNavigationListener,
} from "./types";
import { listenForMessages } from "@/features/web-extension-api/utils/wake-event";
import type { WakeEvents } from "@/features/core/live/background-worker/wake-events";

export class BrowserPageInteractionsService implements PageInteractionsBrowserServiceInterface {
  constructor(
    private readonly deps: {
      browser: typeof chrome;
      wakeEvents?: WakeEvents;
      getWindow: () => Window;
    },
  ) {}

  getRuntimeId(): string {
    return this.deps.browser.runtime.id;
  }

  onRuntimeMessage({
    types,
    listener,
  }: Parameters<
    PageInteractionsBrowserServiceInterface["onRuntimeMessage"]
  >[0]): () => void {
    return listenForMessages({
      runtime: this.deps.browser.runtime,
      held: this.deps.wakeEvents?.messages,
      types,
      listener: (message, sender, sendResponse) =>
        listener({ message, sender, sendResponse }),
    });
  }

  onHistoryStateUpdated(listener: PageNavigationListener): () => void {
    const event =
      this.deps.wakeEvents?.historyStateUpdated ??
      this.deps.browser.webNavigation.onHistoryStateUpdated;
    event.addListener(listener);
    return () =>
      (
        event as typeof event & chrome.events.Event<typeof listener>
      ).removeListener(listener);
  }

  onNavigationCommitted(listener: PageNavigationListener): () => void {
    const event =
      this.deps.wakeEvents?.navigationCommitted ??
      this.deps.browser.webNavigation.onCommitted;
    event.addListener(listener);
    return () =>
      (
        event as typeof event & chrome.events.Event<typeof listener>
      ).removeListener(listener);
  }

  onTabUpdated(
    listener: Parameters<
      PageInteractionsBrowserServiceInterface["onTabUpdated"]
    >[0],
  ): () => void {
    const event =
      this.deps.wakeEvents?.tabUrlChanged ?? this.deps.browser.tabs.onUpdated;
    const handleUpdated: Parameters<typeof event.addListener>[0] = (
      tabId,
      changeInfo,
      tab,
    ) => listener({ tabId, changedUrl: changeInfo.url, url: tab.url });
    event.addListener(handleUpdated);
    return () => event.removeListener(handleUpdated);
  }

  onTabRemoved(listener: (tabId: number) => void): () => void {
    const event = this.deps.browser.tabs.onRemoved;
    event.addListener(listener);
    return () => event.removeListener(listener);
  }

  onRepeatingAlarm(listener: (name: string) => void): (() => void) | undefined {
    const alarms = this.deps.browser.alarms;
    if (!alarms?.create || !alarms.onAlarm?.addListener) return;
    const handleAlarm = (alarm: chrome.alarms.Alarm) => listener(alarm.name);
    alarms.onAlarm.addListener(handleAlarm);
    return () => alarms.onAlarm?.removeListener?.(handleAlarm);
  }

  createRepeatingAlarm(name: string, periodInMinutes: number): void {
    this.deps.browser.alarms.create(name, { periodInMinutes });
  }

  onPageVisible(listener: () => void): () => void {
    const { document } = this.deps.getWindow();
    const handleChange = () => {
      if (document.visibilityState === "visible") listener();
    };
    document.addEventListener("visibilitychange", handleChange);
    return () => document.removeEventListener("visibilitychange", handleChange);
  }

  setBadgeText(
    params: Parameters<
      PageInteractionsBrowserServiceInterface["setBadgeText"]
    >[0],
  ): Promise<void> {
    return this.deps.browser.action.setBadgeText(params);
  }

  getTab(tabId: number) {
    return this.deps.browser.tabs.get(tabId);
  }

  async getActiveTab() {
    const [tab] = await this.deps.browser.tabs.query({
      active: true,
      currentWindow: true,
    });
    return tab;
  }

  createTab(url: string) {
    return this.deps.browser.tabs.create({ url });
  }

  openExtensionPage(path: string): void {
    const { tabs, runtime } = this.deps.browser;
    tabs.create({ url: runtime.getURL(path) });
  }

  openWindow(url: string): void {
    this.deps.getWindow().open(url);
  }
}

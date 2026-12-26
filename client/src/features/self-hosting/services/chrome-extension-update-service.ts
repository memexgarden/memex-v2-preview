import type { BackendProfileWakeEvents } from "../utils/extension/backend-profile-wake-events";
import type { ExtensionUpdateServiceInterface } from "./types";

export class ChromeExtensionUpdateService implements ExtensionUpdateServiceInterface {
  constructor(
    private readonly deps: {
      webExtAPIs: Pick<typeof chrome, "action" | "alarms" | "runtime" | "tabs">;
      /** Held from the first turn of the service worker. */
      updateAvailable: BackendProfileWakeEvents["updateAvailable"];
    },
  ) {}

  getExtensionVersion(): string {
    return this.deps.webExtAPIs.runtime.getManifest().version;
  }

  canRequestUpdate(): boolean {
    return Boolean(this.deps.webExtAPIs.runtime.requestUpdateCheck);
  }

  requestUpdate(): Promise<unknown> {
    return this.deps.webExtAPIs.runtime.requestUpdateCheck();
  }

  setBadgeText(text: string): Promise<void> {
    return this.deps.webExtAPIs.action.setBadgeText({ text });
  }

  setTitle(title: string): Promise<void> {
    return this.deps.webExtAPIs.action.setTitle({ title });
  }

  openExtensionPage(path: string): Promise<unknown> {
    return this.deps.webExtAPIs.tabs.create({
      url: this.deps.webExtAPIs.runtime.getURL(path),
    });
  }

  async isExtensionPageOpen(path: string): Promise<boolean> {
    const url = this.deps.webExtAPIs.runtime.getURL(path);
    const tabs = await this.deps.webExtAPIs.tabs.query({});
    return tabs.some((tab) => tab.url?.startsWith(url) === true);
  }

  createAlarm(params: {
    name: string;
    delayInMinutes?: number;
    periodInMinutes: number;
  }): Promise<void> {
    const { name, ...timing } = params;
    return this.deps.webExtAPIs.alarms.create(name, timing);
  }

  clearAlarm(name: string): Promise<boolean> {
    return this.deps.webExtAPIs.alarms.clear(name);
  }

  onAlarm(listener: (name: string) => void): void {
    this.deps.webExtAPIs.alarms.onAlarm.addListener((alarm) =>
      listener(alarm.name),
    );
  }

  onUpdateAvailable(listener: () => void): void {
    this.deps.updateAvailable.addListener(listener);
  }

  reload(): void {
    this.deps.webExtAPIs.runtime.reload();
  }
}

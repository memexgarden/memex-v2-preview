import type {
  CheckoutTab,
  CheckoutTabsServiceInterface,
  CheckoutTabUpdateListener,
} from "./types";

export class WebExtensionCheckoutTabsService implements CheckoutTabsServiceInterface {
  constructor(private readonly deps: { tabs: typeof chrome.tabs }) {}

  open(url: string): Promise<CheckoutTab> {
    return this.deps.tabs.create({ url });
  }

  close(tabId: number): Promise<void> {
    return this.deps.tabs.remove(tabId);
  }

  activate(tabId: number): Promise<CheckoutTab | undefined> {
    return this.deps.tabs.update(tabId, { active: true });
  }

  findByUrl(url: string): Promise<CheckoutTab[]> {
    return this.deps.tabs.query({ url });
  }

  addUpdateListener(listener: CheckoutTabUpdateListener): void {
    this.deps.tabs.onUpdated.addListener(listener);
  }

  removeUpdateListener(listener: CheckoutTabUpdateListener): void {
    this.deps.tabs.onUpdated.removeListener(listener);
  }
}

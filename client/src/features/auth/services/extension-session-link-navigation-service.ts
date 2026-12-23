import type { ExtensionSessionLinkNavigationServiceInterface } from "./types";

export class ExtensionSessionLinkNavigationService implements ExtensionSessionLinkNavigationServiceInterface {
  constructor(
    private readonly deps: { navigation: typeof chrome.webNavigation },
  ) {}

  register(
    listener: (details: {
      frameId: number;
      tabId: number;
      url: string;
    }) => void,
  ): boolean {
    if (!this.deps.navigation) {
      return false;
    }
    const filter = { url: [{ schemes: ["http", "https"] }] };
    this.deps.navigation.onCompleted.addListener(listener, filter);
    // Signing in on the web app routes within the page.
    this.deps.navigation.onHistoryStateUpdated.addListener(listener, filter);
    return true;
  }
}

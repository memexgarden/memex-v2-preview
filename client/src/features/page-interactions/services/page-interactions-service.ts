import { Effect } from "effect";
import type { BackgroundServicesDeps } from "@/features/core/live/services/background/types";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  CurrentWindowTabImportPreview,
  PageInteractionsServiceInterface,
} from "./types";
import type {
  PageEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";

interface Deps extends Pick<
  BackgroundServicesDeps,
  "webExtAPIs" | "contentScriptRpcClient"
> {
  logger: LoggerServiceInterface;
}

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export class PageInteractionsService implements PageInteractionsServiceInterface {
  constructor(private readonly deps: Deps) {}

  private getUnsupportedTabReason(url?: string): string {
    const trimmedUrl = url?.trim();
    if (!trimmedUrl) {
      return "This tab has no URL to import.";
    }

    try {
      const parsedUrl = new URL(trimmedUrl);
      if (
        parsedUrl.protocol === "chrome:" ||
        parsedUrl.protocol === "edge:" ||
        parsedUrl.protocol === "brave:" ||
        parsedUrl.protocol === "about:"
      ) {
        return "Browser pages cannot be imported.";
      }
      if (
        parsedUrl.protocol === "chrome-extension:" ||
        parsedUrl.protocol === "moz-extension:"
      ) {
        return "Extension pages cannot be imported.";
      }
      if (parsedUrl.protocol === "file:") {
        return "Local files cannot be imported.";
      }
    } catch {
      return "This tab URL is invalid.";
    }

    return "Only http and https pages can be imported.";
  }

  private getTabsForCurrentWindow(
    callingTabId?: number,
  ): Effect.Effect<chrome.tabs.Tab[], unknown> {
    const { tabs } = this.deps.webExtAPIs;
    return Effect.gen(function* () {
      if (callingTabId != null) {
        const callingTab = yield* tryAsync(() => tabs.get(callingTabId));
        if (callingTab.windowId != null) {
          return yield* tryAsync(() =>
            tabs.query({ windowId: callingTab.windowId }),
          );
        }
      }

      const [activeTab] = yield* tryAsync(() =>
        tabs.query({ active: true, currentWindow: true }),
      );
      return yield* tryAsync(() =>
        tabs.query(
          activeTab?.windowId != null
            ? { windowId: activeTab.windowId }
            : { currentWindow: true },
        ),
      );
    });
  }

  getPageEntityDataFromTab: PageInteractionsServiceInterface["getPageEntityDataFromTab"] =
    (tabId) =>
      tryAsync(() =>
        this.deps
          .contentScriptRpcClient({ tabId })
          .contentExtraction.getCurrentPageData(),
      ).pipe(
        Effect.catch((error) => {
          this.deps.logger.error(
            "Failed to get page entity data via messaging",
            { error },
          );
          // Fallback to basic tab data if content script is not available
          return tryAsync(() => this.deps.webExtAPIs.tabs.get(tabId)).pipe(
            Effect.map(
              (tab) =>
                ({
                  url: tab.url ?? "",
                  user_id: "",
                  title: tab.title ?? "",
                  favicon_url: tab.favIconUrl,
                  normalized_url: normalizeUrl(tab.url ?? ""),
                  created_at: Date.now(),
                  updated_at: Date.now(),
                }) as Partial<PageEntity | SubstackPostEntity>,
            ),
          );
        }),
      );

  getCurrentWindowTabImportPreview: PageInteractionsServiceInterface["getCurrentWindowTabImportPreview"] =
    (callingTabId) =>
      this.getTabsForCurrentWindow(callingTabId).pipe(
        Effect.map((tabs) => this.buildTabImportPreview(tabs)),
      );

  private buildTabImportPreview(
    tabs: chrome.tabs.Tab[],
  ): CurrentWindowTabImportPreview {
    const preview: CurrentWindowTabImportPreview = {
      supportedTabs: [],
      unsupportedTabs: [],
    };

    for (const tab of tabs) {
      const title = tab.title?.trim() || tab.url || "Untitled tab";
      const faviconUrl = tab.favIconUrl;

      if (tab.id == null) {
        preview.unsupportedTabs.push({
          title,
          url: tab.url,
          faviconUrl,
          reason: "This tab has no browser tab id.",
        });
        continue;
      }

      const url = tab.url?.trim();
      if (!url) {
        preview.unsupportedTabs.push({
          tabId: tab.id,
          title,
          faviconUrl,
          reason: this.getUnsupportedTabReason(url),
        });
        continue;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(url);
      } catch {
        preview.unsupportedTabs.push({
          tabId: tab.id,
          title,
          url,
          faviconUrl,
          reason: this.getUnsupportedTabReason(url),
        });
        continue;
      }

      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        preview.unsupportedTabs.push({
          tabId: tab.id,
          title,
          url,
          faviconUrl,
          reason: this.getUnsupportedTabReason(url),
        });
        continue;
      }

      preview.supportedTabs.push({
        tabId: tab.id,
        title,
        url,
        faviconUrl,
      });
    }

    return preview;
  }

  extractPageContentFromTabId: PageInteractionsServiceInterface["extractPageContentFromTabId"] =
    (tabId) =>
      tryAsync(() =>
        this.deps
          .contentScriptRpcClient({ tabId })
          .contentExtraction.extractPageContent(),
      ).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.deps.logger.error(
              "Failed to extract page content via messaging",
              { error },
            ),
          ),
        ),
      );
}

import type { PageEntity } from "@app/common/features/page-interactions/types";
import type { PageInteractionsServiceInterface } from "./types";

export class TestPageInteractionsServices implements PageInteractionsServiceInterface {
  getPageEntityDataFromTab: PageInteractionsServiceInterface["getPageEntityDataFromTab"] =
    async (_tabId) => {
      return {
        id: "test-page-id",
        type: "web" as const,
        tag_ids: [],
        title: "Test Page",
        url: "https://example.com",
        normalized_url: "https://example.com",
        created_at: Date.now(),
        updated_at: Date.now(),
      } satisfies Partial<PageEntity>;
    };

  getCurrentWindowTabImportPreview: PageInteractionsServiceInterface["getCurrentWindowTabImportPreview"] =
    async () => ({
      supportedTabs: [
        {
          tabId: 1,
          title: "Test Page",
          url: "https://example.com",
        },
      ],
      unsupportedTabs: [],
    });

  extractPageContentFromTabId: PageInteractionsServiceInterface["extractPageContentFromTabId"] =
    async (_tabId) => {
      return {
        cleanedHtml: "<html><body>Test page content</body></html>",
        innerText: "Test page content",
      };
    };

  scrollToSelector: PageInteractionsServiceInterface["scrollToSelector"] =
    async (_selectorId, _tabId) => {};
}

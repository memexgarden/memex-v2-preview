// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import { setupContentScriptLogicTest } from "./test-fixtures/content-script-harness";

const PAGE_URL = "https://example.com/articles/save";
const PAGE_HTML = "<html><body><p>Page body for the save</p></body></html>";

const unsavedStatus = async () => ({ unsaved: true });

async function setupUnsavedPage(
  pageInteractions: Record<string, (...args: never[]) => unknown>,
) {
  const harness = await setupContentScriptLogicTest({
    url: PAGE_URL,
    remote: {
      pageInteractions: {
        getPersonalPageStatus: unsavedStatus,
        ...pageInteractions,
      },
    },
  });
  harness.contentExtraction.setPageContent({
    cleanedHtml: PAGE_HTML,
    innerText: "Page body for the save",
  });
  const pageId = harness.logic.state.currentContentEntity;
  if (!pageId) throw new Error("The page did not load");
  return { ...harness, pageId };
}

describe("ContentScriptGlobalUILogic page save", () => {
  it("builds the save request from the page metadata and its HTML", async () => {
    const { logic, pageId } = await setupUnsavedPage({});

    const request =
      await logic.pageHelperContentScript.getCurrentPageSaveRequest();

    expect(request.skipFetchHydration).toBe(true);
    expect(request.data).toMatchObject({
      id: pageId,
      type: "web",
      url: PAGE_URL,
      external_id: "example.com--articles--save",
      html: PAGE_HTML,
      unsaved: true,
    });
  });

  it("saves the page with createPageFromData and caches the saved entity", async () => {
    const created: unknown[] = [];
    const { logic, pageId, callsTo } = await setupUnsavedPage({
      createPageFromData: async (request: { data: { id: string } }) => {
        created.push(request);
        return buildPageEntity("saved-page-9", {
          title: "Saved by the server",
          url: PAGE_URL,
        });
      },
    });

    const saved = await logic.saveCurrentPageAndWait();

    expect(saved).toMatchObject({ id: "saved-page-9", unsaved: false });
    expect(callsTo("pageInteractions", "createPageFromData")).toEqual([
      expect.objectContaining({
        skipFetchHydration: true,
        data: expect.objectContaining({
          id: pageId,
          type: "web",
          url: PAGE_URL,
          html: PAGE_HTML,
        }),
      }),
    ]);
    expect(logic.state.currentContentEntity).toBe("saved-page-9");
    expect(logic.state.contentEntities["saved-page-9"]).toMatchObject({
      title: "Saved by the server",
      unsaved: false,
    });
    expect(logic.state.contentEntities[pageId]).toBeUndefined();
    expect(logic.state.pendingSearchEntries["saved-page-9"]).toMatchObject({
      loadState: "success",
    });
  });

  it("saves the page as a receipt request with saveCurrentPage", async () => {
    const h2 = await setupUnsavedPage({
      saveContentEntity: async () => ({
        ok: true,
        processingRequestId: "request-1",
      }),
      subscribeToContentProcessingRealtime: async () => undefined,
      getContentProcessingJobStatus: async () => null,
      unsubscribeFromContentProcessingRealtime: async () => undefined,
    });

    const { logic, pageId, callsTo } = h2;
    await logic.saveCurrentPage();

    const [request] = callsTo(
      "pageInteractions",
      "saveContentEntity",
    ) as Array<{
      data: Partial<ContentEntity>;
      responseMode: string;
      skipFetchHydration: boolean;
    }>;
    expect(request.responseMode).toBe("receipt");
    expect(request.skipFetchHydration).toBe(true);
    expect(request.data).toMatchObject({
      id: pageId,
      type: "web",
      url: PAGE_URL,
      normalized_url: "example.com/articles/save",
      external_id: "example.com--articles--save",
      html: PAGE_HTML,
    });
    expect(request.data).not.toHaveProperty("unsaved");
    expect(logic.state.contentEntities[pageId]).toMatchObject({
      unsaved: false,
      jobId: "request-1",
    });
    expect(h2.capturedErrors).toEqual([]);
  });

  it("does nothing when the page is not ready for storage operations", async () => {
    const { logic, callsTo } = await setupContentScriptLogicTest({
      url: "https://x.com/home",
      remote: { pageInteractions: { getPersonalPageStatus: unsavedStatus } },
    });

    await logic.saveCurrentPage();
    await logic.saveCurrentPageAndWait();

    expect(callsTo("pageInteractions", "saveContentEntity")).toEqual([]);
    expect(callsTo("pageInteractions", "createPageFromData")).toEqual([]);
  });

  it("reports a failed save, restores the unsaved entity and rethrows", async () => {
    const { logic, pageId, events, capturedErrors } = await setupUnsavedPage({
      createPageFromData: async () => {
        throw new Error("Server refused the page");
      },
    });

    await expect(logic.saveCurrentPageAndWait()).rejects.toThrow(
      "Server refused the page",
    );

    expect(capturedErrors).toContainEqual(
      expect.objectContaining({
        type: "captureError",
        options: { context: "cs-save-current-page-failed", errorClass: "red" },
      }),
    );
    expect(events).toContainEqual({
      type: "showError",
      errorCategory: "red",
      message: "Error saving page: Server refused the page",
    });
    expect(logic.state.contentEntities[pageId]).toMatchObject({
      unsaved: true,
    });
    expect(logic.state.pendingSearchEntries[pageId]).toBeUndefined();
  });
});

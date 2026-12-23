import { describe, expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import { setupSharedContentScriptApp } from "./test-fixtures/shared-read-app";

const PAGE_URL = "https://example.com/articles/save";
const PAGE_HTML = "<html><body><p>Page body for the save</p></body></html>";

async function setupUnsavedPage(
  pageInteractions: Record<string, (...args: never[]) => unknown>,
) {
  const harness = await setupSharedContentScriptApp({
    url: PAGE_URL,
    remote: { pageInteractions },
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
    const { logic, callsTo } = await setupSharedContentScriptApp({
      url: "https://x.com/home",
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

  it("hydrates the signed-in profile and reads that account's auto-tagging rules from storage after a receipt save", async () => {
    const harness = await setupSharedContentScriptApp({
      url: PAGE_URL,
      initialize: false,
      initialInputs: { deferBootBundleUntilSearchSettled: true },
    });
    const { logic, sql, cloud, firstUser, secondUser, paths, capturedErrors } =
      harness;
    const { rows: tags } = await sql.query<{ id: string }>(
      "insert into public.user_tags (user_id, name) values ($1, $2), ($3, $4) returning id",
      [firstUser.id, firstUser.email, secondUser.id, secondUser.email],
    );
    const { rows: rules } = await sql.query<{ id: string }>(
      "insert into public.user_auto_tagging_rules (user_id, tag_id, add_tag_ids, enabled, text_queries) values ($1, $2, array[$2]::uuid[], true, array['save']), ($3, $4, array[$4]::uuid[], true, array['other']) returning id",
      [firstUser.id, tags[0].id, secondUser.id, tags[1].id],
    );
    const [firstRuleId, secondRuleId] = rules.map((row) => row.id);
    cloud.setMockResponse("save-content-entity", async () => ({
      ok: true,
      processingRequestId: crypto.randomUUID(),
    }));

    await logic.initialize();
    harness.contentExtraction.setPageContent({
      cleanedHtml: PAGE_HTML,
      innerText: "Page body for the save",
    });
    await logic.saveCurrentPage();

    await vi.waitFor(() => {
      expect(logic.plugins.autoTagging.state.loadState).toBe("success");
    });
    expect(logic.state.user?.id).toBe(firstUser.id);
    expect(paths).toContain("memex_get_page_user_profile");
    expect(paths).toContain("user_auto_tagging_rules");
    expect(Object.keys(logic.plugins.autoTagging.state.rulesById)).toEqual([
      firstRuleId,
    ]);
    expect(logic.plugins.autoTagging.state.rulesById).not.toHaveProperty(
      secondRuleId,
    );
    expect(capturedErrors).toEqual([]);
  });
});

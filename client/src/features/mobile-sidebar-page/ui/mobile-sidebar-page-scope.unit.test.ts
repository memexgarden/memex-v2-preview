// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  buildPayingUser,
  createDeferred,
  noteReferences,
  openMobileSidebar,
  openResolvedPage,
  PAGE_URL,
  settle,
} from "./test-fixtures/mobile-sidebar-page-harness";

const savedPage = buildPageEntity("saved-page", {
  url: PAGE_URL,
  normalized_url: "news.example.com/story",
  title: "Saved story",
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MobileSidebarPageLogic page scope", () => {
  it("shows an unsaved page with its app title and serves the page helper", async () => {
    const sidebar = await openMobileSidebar();
    const { app, globalLogic, reports } = sidebar;
    const pageId = await openResolvedPage(sidebar);

    expect(globalLogic.state.contentEntities[pageId]).toMatchObject({
      url: PAGE_URL,
      title: "Story",
      unsaved: true,
    });
    expect(globalLogic.state.pageReadyForStorageOps).toBe(true);
    expect(app.pageHelperCalls).toEqual([]);

    app.startPageHelper();
    await settle();
    expect(app.pageHelperCalls.map(({ method }) => method)).toEqual([
      "applyParentStateUpdate",
      "extractPageContent",
    ]);
    expect(app.cancelledPageHelperCallIds).toEqual([]);
    expect(app.pageHelperCalls[0].args[0]).toMatchObject({
      currentContentEntity: pageId,
      pageTitle: "Story",
    });
    expect(reports()).toEqual([]);
  });

  it("looks the page up again for another URL, but not for another title", async () => {
    const lookups: string[] = [];
    const sidebar = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: async (request: {
            normalizedUrl: string;
          }) => {
            lookups.push(request.normalizedUrl);
            return { page: null, unsaved: true };
          },
        },
      },
    });
    const { app, globalLogic } = sidebar;
    const pageId = await openResolvedPage(sidebar);
    app.openPage({
      url: PAGE_URL,
      title: "New title",
      documentKey: "document-1",
    });
    await settle();
    expect(globalLogic.state.currentContentEntity).toBe(pageId);
    expect(lookups).toEqual(["news.example.com/story"]);

    app.openPage({ url: `${PAGE_URL}/2`, documentKey: "document-1" });
    expect(globalLogic.state.currentContentEntity).toBeUndefined();
    expect(globalLogic.state.pageReadyForStorageOps).toBe(false);
    await settle();
    expect(lookups).toEqual([
      "news.example.com/story",
      "news.example.com/story/2",
    ]);
    expect(globalLogic.state.currentContentEntity).not.toBe(pageId);
  });

  it("does not look up a page that the library cannot hold", async () => {
    const lookup = vi.fn(async () => ({ page: null, unsaved: true }));
    const { app } = await openMobileSidebar({
      remote: { pageInteractions: { getContentInfoByExternalId: lookup } },
    });
    app.openPage({ url: "https://x.com/home", documentKey: "document-1" });
    app.openPage({ url: "about:blank", documentKey: "document-2" });
    app.openPage({ url: null, documentKey: "document-3" });
    await settle();
    expect(lookup).not.toHaveBeenCalled();
    await expect(
      app.callFromPage("pageInteractions", "generateContentId"),
    ).rejects.toThrow("The app reported no page");
  });

  it("waits for the sign-in, and forgets a page that left before it", async () => {
    const lookups: string[] = [];
    const { app, globalLogic } = await openMobileSidebar({
      user: null,
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: async (request: {
            normalizedUrl: string;
          }) => {
            lookups.push(request.normalizedUrl);
            return { page: null, unsaved: true };
          },
        },
      },
    });
    app.openPage({ url: `${PAGE_URL}/old`, documentKey: "document-1" });
    app.openPage({ url: PAGE_URL, documentKey: "document-2" });
    await settle();
    expect(lookups).toEqual([]);

    globalLogic.acceptAuthenticatedUser(buildPayingUser());
    await settle();
    expect(lookups).toEqual(["news.example.com/story"]);
    expect(globalLogic.state.currentContentEntity).toBeDefined();
  });

  it("loads the saved page with its notes before a page call runs", async () => {
    const note = buildAnnotationEntity("note-1", "Own note", {
      user_id: "user-1",
    });
    const notes = createDeferred<ContentReferences>();
    const deleted: unknown[] = [];
    const { app, globalLogic } = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: async () => ({
            page: savedPage,
            unsaved: false,
          }),
          getReferencesForContentId: () => notes.promise,
          deleteAnnotation: async (params: unknown) => {
            deleted.push(params);
          },
        },
      },
    });
    app.openPage({ url: PAGE_URL, documentKey: "document-1" });
    const call = app.callFromPage("pageInteractions", "deleteAnnotation", {
      annotationContentId: "note-1",
    });
    await settle();
    expect(globalLogic.state.currentContentEntity).toBeUndefined();
    expect(deleted).toEqual([]);

    notes.resolve(noteReferences([note]));
    await call;
    expect(globalLogic.state.currentContentEntity).toBe("saved-page");
    expect(deleted).toEqual([
      { annotationContentId: "note-1", expectedUserId: "user-1" },
    ]);
  });

  it("waits for a notes load that another caller started", async () => {
    const notes = createDeferred<ContentReferences>();
    const { app, globalLogic, reports } = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: async () => ({ page: savedPage }),
          getReferencesForContentId: () => notes.promise,
        },
      },
    });
    const otherLoad = globalLogic.loadNotesForContentId("saved-page");
    app.openPage({ url: PAGE_URL, documentKey: "document-1" });
    await settle();
    expect(globalLogic.state.currentContentEntity).toBeUndefined();

    notes.resolve(noteReferences([]));
    await otherLoad;
    await settle();
    expect(globalLogic.state.currentContentEntity).toBe("saved-page");
    expect(reports()).toEqual([]);
  });

  it("reports notes that another caller could not load", async () => {
    const notes = createDeferred<ContentReferences>();
    const { app, globalLogic, reports } = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: async () => ({ page: savedPage }),
          getReferencesForContentId: () => notes.promise,
        },
      },
    });
    const otherLoad = globalLogic
      .loadNotesForContentId("saved-page")
      .catch(() => undefined);
    app.openPage({ url: PAGE_URL, documentKey: "document-1" });
    await settle();
    notes.reject(new Error("Offline"));
    await otherLoad;
    await settle();
    expect(reports()).toContain(
      "mobile-sidebar:resolve-page: The notes for this page could not be loaded",
    );
    expect(globalLogic.state.currentContentEntity).toBeUndefined();
  });

  it("refuses a saved item of another site", async () => {
    const { app, globalLogic, reports } = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: async () => ({
            page: buildPageEntity("elsewhere"),
          }),
        },
      },
    });
    app.openPage({ url: PAGE_URL, documentKey: "document-1" });
    await settle();
    expect(reports()).toEqual([
      "mobile-sidebar:resolve-page: The saved item for this URL is of another site",
    ]);
    expect(globalLogic.state.contentEntities.elsewhere).toBeUndefined();
  });

  it("does not report the failed lookup of a page that left", async () => {
    const lookup = createDeferred<never>();
    let isFirst = true;
    const { app, reports } = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: () => {
            if (!isFirst) return Promise.resolve({ page: null });
            isFirst = false;
            return lookup.promise;
          },
        },
      },
    });
    app.openPage({ url: PAGE_URL, documentKey: "document-1" });
    await settle();
    app.openPage({ url: `${PAGE_URL}/2`, documentKey: "document-2" });
    lookup.reject(new Error("Offline"));
    await settle();
    expect(reports()).toEqual([]);
  });

  it("does not report the failed saved-state check of a page that left", async () => {
    const check = createDeferred<never>();
    let lookups = 0;
    const sidebar = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: () => {
            lookups += 1;
            return lookups === 2
              ? check.promise
              : Promise.resolve({ page: null });
          },
          saveContentEntity: async () => ({ processingRequestId: "job-1" }),
        },
      },
    });
    const { app, reports } = sidebar;
    await openResolvedPage(sidebar);
    await app.callFromPage("pageInteractions", "saveContentEntity", {
      data: { url: PAGE_URL },
    });
    expect(lookups).toBe(2);

    app.openPage({ url: `${PAGE_URL}/2`, documentKey: "document-2" });
    check.reject(new Error("Offline"));
    await settle();
    expect(reports()).toEqual([]);
  });

  for (const leave of ["another page opens", "the view closes"] as const) {
    it(`does not report a state push that ends because ${leave}`, async () => {
      const sidebar = await openMobileSidebar();
      const { app, logic, reports } = sidebar;
      await openResolvedPage(sidebar);
      app.pageHelper.applyParentStateUpdate = () => new Promise(() => {});
      app.startPageHelper();
      await settle();
      expect(app.pageHelperCalls.map(({ method }) => method)).toEqual([
        "applyParentStateUpdate",
      ]);

      if (leave === "the view closes") await logic.cleanup();
      else app.openPage({ url: PAGE_URL, documentKey: "document-2" });
      await settle();
      expect(app.cancelledPageHelperCallIds).toEqual(
        leave === "the view closes" ? [app.pageHelperCalls[0].id] : [],
      );
      expect(reports()).toEqual([]);
    });
  }

  it("reports a state push that the page refuses", async () => {
    const sidebar = await openMobileSidebar();
    const { app, reports } = sidebar;
    await openResolvedPage(sidebar);
    vi.useFakeTimers();
    app.pageHelper.applyParentStateUpdate = () => new Promise(() => {});
    app.startPageHelper();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(app.cancelledPageHelperCallIds).toEqual([app.pageHelperCalls[0].id]);
    expect(reports()).toHaveLength(1);
    expect(reports()[0]).toContain("mobile-sidebar:push-page-state");
  });

  it("fails the calls of a page that did not resolve in 15 seconds", async () => {
    const { app } = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: () => new Promise(() => {}),
        },
      },
    });
    vi.useFakeTimers();
    app.openPage({ url: PAGE_URL, documentKey: "document-1" });
    const failure = vi.fn();
    const call = app
      .callFromPage("pageInteractions", "generateContentId")
      .catch((error: Error) => failure(error.message));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(failure).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await call;
    expect(failure).toHaveBeenCalledWith("The page is not ready for Memex yet");
  });

  it("never runs a waiting call of one URL on the next one", async () => {
    const generateContentId = vi.fn(async () => "new-id");
    const { app } = await openMobileSidebar({
      remote: { pageInteractions: { generateContentId } },
    });
    app.openPage({ url: PAGE_URL, documentKey: "document-1" });
    const call = app.callFromPage("pageInteractions", "generateContentId");
    const failure = expect(call).rejects.toThrow("The page changed");
    app.openPage({ url: `${PAGE_URL}/2`, documentKey: "document-1" });
    await failure;
    await settle();
    expect(generateContentId).not.toHaveBeenCalled();
    await expect(
      app.callFromPage("pageInteractions", "generateContentId"),
    ).resolves.toBe("new-id");
  });

  it("checks the saved state after a save through the page", async () => {
    let page: unknown = null;
    const noteLoads: string[] = [];
    const sidebar = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: async () => ({ page }),
          getReferencesForContentId: async (request: { contentId: string }) => {
            noteLoads.push(request.contentId);
            return noteReferences([]);
          },
          saveContentEntity: async () => ({ processingRequestId: "job-1" }),
        },
      },
    });
    const { app, globalLogic } = sidebar;
    const unsavedId = await openResolvedPage(sidebar);
    page = savedPage;
    await app.callFromPage("pageInteractions", "saveContentEntity", {
      data: { url: PAGE_URL },
    });
    await settle();

    expect(unsavedId).not.toBe("saved-page");
    expect(globalLogic.state.currentContentEntity).toBe("saved-page");
    expect(globalLogic.state.contentEntities["saved-page"]).toMatchObject({
      unsaved: false,
    });
    expect(noteLoads).toContain("saved-page");
  });

  it.each([
    ["the page that sent it", PAGE_URL, ["sidebarOpen"]],
    ["no later page of the site", `${PAGE_URL}/2`, []],
  ])("opens the notes for %s", async (_, nextUrl, expected) => {
    const sidebar = await openMobileSidebar();
    const { app, events } = sidebar;
    const pageId = await openResolvedPage(sidebar);
    await sidebar.mountSidebar();
    events.length = 0;
    // The check of many highlights holds the messages that come after it.
    app.emitFromPage("viewer-content-bridge-sync", "frameStateUpdate", {
      contentEntities: Object.fromEntries(
        Array.from({ length: 4_000 }, (_unused, index) => [
          `highlight-${index}`,
          {
            id: `highlight-${index}`,
            type: "selector",
            selector_type: "text_selector",
            target_id: pageId,
            quote: `Quote ${index}`,
          },
        ]),
      ),
    });
    app.emitFromPage("content-script", "event", {
      type: "sidebarOpen",
      route: "notes",
    });
    app.emitFromPage("content-script", "event", {
      type: "autoHighlightModeChanged",
      isActive: true,
    });

    app.openPage({ url: nextUrl, documentKey: "document-1" });
    await expect
      .poll(() => events.map(({ type }) => type))
      .toEqual([...expected, "autoHighlightModeChanged"]);
  });
});

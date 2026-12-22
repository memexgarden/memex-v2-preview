// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("MobileSidebarPageLogic page save", () => {
  it("saves the fields of the page under the URL that the app reported", async () => {
    const saves: { data: Record<string, unknown> }[] = [];
    const sidebar = await openMobileSidebar({
      remote: {
        pageInteractions: {
          saveContentEntity: async (request: {
            data: Record<string, unknown>;
          }) => {
            saves.push(request);
            return { ...savedPage };
          },
        },
      },
    });
    const { app, events, globalLogic, panelRequests } = sidebar;
    await openResolvedPage(sidebar);
    app.startPageHelper();
    app.pageHelper.getCurrentPageSaveRequest = () => ({
      data: {
        url: "https://evil.example.org/",
        author: "Ann",
        tag_ids: ["tag-1"],
        html: "<p>Story</p>",
      },
    });
    await sidebar.mountSidebar();
    const requestsBefore = panelRequests().length;
    app.runCommand("savePage");
    // The panel closes at once; the save needs no surface.
    expect(panelRequests().slice(requestsBefore)).toEqual(["close"]);
    await settle();

    expect(saves).toHaveLength(1);
    expect(saves[0].data).toMatchObject({
      url: PAGE_URL,
      author: "Ann",
      html: "<p>Story</p>",
    });
    expect(saves[0].data.tag_ids).not.toEqual(["tag-1"]);
    expect(globalLogic.state.currentContentEntity).toBe("saved-page");
    expect(events.map(({ type }) => type)).not.toContain("showError");

    app.runCommand("savePage");
    await settle();
    expect(saves).toHaveLength(1);
  });

  it("tells the person when the save fails, also after the view closed", async () => {
    const save = createDeferred<never>();
    const sidebar = await openMobileSidebar({
      remote: { pageInteractions: { saveContentEntity: () => save.promise } },
    });
    const { app, events, logic, reports } = sidebar;
    await openResolvedPage(sidebar);
    app.startPageHelper();
    app.pageHelper.getCurrentPageSaveRequest = () => ({ data: {} });
    await sidebar.mountSidebar();
    app.runCommand("savePage");
    await settle();
    await logic.cleanup();
    save.reject(new Error("Offline"));
    await settle();

    expect(events).toContainEqual({
      type: "showError",
      errorCategory: "red",
      message: "Error saving page: Offline",
    });
    expect(reports()).toContain("mobile-sidebar:save-page: Offline");
  });

  it("shows only the credits overlay when the person has no credits", async () => {
    const saveContentEntity = vi.fn();
    const sidebar = await openMobileSidebar({
      user: buildPayingUser(0),
      remote: { pageInteractions: { saveContentEntity } },
    });
    const { app, events, globalLogic, logic, reports } = sidebar;
    await openResolvedPage(sidebar);
    await sidebar.mountSidebar();
    app.runCommand("savePage");
    await settle();

    expect(globalLogic.fullScreenOverlayStore.getSnapshot()?.type).toBe(
      "out-of-credits",
    );
    expect(logic.state.hasFullScreenOverlay).toBe(true);
    expect(sidebar.panelRequests().at(-1)).toBe("open");
    expect(saveContentEntity).not.toHaveBeenCalled();
    expect(events.map(({ type }) => type)).not.toContain("showError");
    expect(reports()).toEqual([]);
  });

  it("does not save when the page changed during the save request", async () => {
    const saveContentEntity = vi.fn();
    const sidebar = await openMobileSidebar({
      remote: { pageInteractions: { saveContentEntity } },
    });
    const { app, events } = sidebar;
    await openResolvedPage(sidebar);
    const request = createDeferred<unknown>();
    app.pageHelper.getCurrentPageSaveRequest = () => request.promise;
    app.startPageHelper();
    await sidebar.mountSidebar();
    app.runCommand("savePage");
    await settle();
    app.openPage({ url: `${PAGE_URL}/2`, documentKey: "document-1" });
    request.resolve({ data: {} });
    await settle();
    expect(saveContentEntity).not.toHaveBeenCalled();
    expect(events).toContainEqual(
      expect.objectContaining({
        message: "Error saving page: The page changed before it could be saved",
      }),
    );
  });
});

describe("MobileSidebarPageLogic commands", () => {
  const sidebarOpen = { type: "sidebarOpen", mode: "sidebar", forceOpen: true };

  it("turns each command of the app into its sidebar event", async () => {
    const sidebar = await openMobileSidebar();
    const { app, events } = sidebar;
    const contentId = await openResolvedPage(sidebar);
    await sidebar.mountSidebar();
    const run = (action: string, options?: Record<string, unknown>) => {
      events.length = 0;
      app.runCommand(action, options);
      return [...events];
    };
    expect(run("open")).toEqual([sidebarOpen]);
    expect(run("search")).toEqual([{ ...sidebarOpen, route: "search" }]);
    expect(run("showNotes")).toEqual([{ ...sidebarOpen, route: "notes" }]);
    expect(run("menu", { triggerViewportY: 0.4 })).toEqual([
      { type: "sidebarMenuOpenRequested", triggerViewportY: 0.4 },
    ]);
    expect(run("askAi")).toEqual([
      {
        ...sidebarOpen,
        route: "agent-chat",
        tab: "summarize",
        initEditor: { "memex-reference": { contentId } },
      },
    ]);
    expect(run("addTag")).toEqual([
      { type: "shortcutTriggered", shortcutId: "addTag" },
    ]);
    expect(run("unknown")).toEqual([]);
  });

  it("opens the menu inside the sidebar next to the page", async () => {
    const sidebar = await openMobileSidebar({ layout: "side" });
    await sidebar.mountSidebar();
    sidebar.app.runCommand("menu");
    expect(sidebar.events).toEqual([sidebarOpen]);
  });

  it("opens the note of a highlight only when it belongs to the page", async () => {
    const highlight = {
      id: "highlight-1",
      type: "selector",
      selector_type: "text_selector",
      quote: "Quote",
      target_id: "saved-page",
      created_at: 1,
      updated_at: 1,
    } as never;
    const note = buildAnnotationEntity("note-1", "Note");
    const sidebar = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: async () => ({ page: savedPage }),
          getReferencesForContentId: async () => ({
            ...noteReferences([note, highlight]),
            rootReferenceIds: ["note-1"],
          }),
        },
      },
    });
    const { app, events, globalLogic } = sidebar;
    vi.spyOn(
      globalLogic.plugins.highlightAnchoring,
      "findAnnotationsBySelectorId",
    ).mockImplementation((id) => (id === "highlight-1" ? [note] : []));
    await openResolvedPage(sidebar);
    await sidebar.mountSidebar();
    events.length = 0;
    app.runCommand("showNotes", { selectorId: "highlight-1" });
    app.runCommand("showNotes", { selectorId: "highlight-of-another-page" });
    expect(events).toEqual([
      { ...sidebarOpen, route: "notes", notesContentEntityId: "note-1" },
      { ...sidebarOpen, route: "notes" },
    ]);
  });

  it("keeps the latest command until the sidebar's code loaded", async () => {
    const { app, events, mountSidebar } = await openMobileSidebar();
    app.runCommand("search");
    app.runCommand("open");
    const mounted = mountSidebar();
    // The sidebar's own listeners start after its first report.
    expect(events).toEqual([]);
    await mounted;
    expect(events).toEqual([sidebarOpen]);
  });

  it("runs a checked page event once, and the command of a refused one", async () => {
    const sidebar = await openMobileSidebar();
    const { app, events } = sidebar;
    await openResolvedPage(sidebar);
    await sidebar.mountSidebar();
    events.length = 0;
    app.emitFromPage("content-script", "event", {
      type: "sidebarOpen",
      route: "notes",
    });
    await settle();
    app.runCommand("showNotes");
    expect(events).toEqual([{ ...sidebarOpen, route: "notes" }]);

    events.length = 0;
    app.emitFromPage("content-script", "event", {
      type: "sidebarOpen",
      route: "settings",
    });
    await settle();
    expect(events).toEqual([]);
    app.runCommand("open");
    expect(events).toEqual([sidebarOpen]);
  });

  it("closes the panel again when a command shows no surface", async () => {
    const { app, logic, panelRequests } = await openMobileSidebar();
    vi.useFakeTimers();
    app.runCommand("open");
    vi.advanceTimersByTime(9_999);
    expect(panelRequests()).toEqual(["close"]);
    vi.advanceTimersByTime(1);
    expect(panelRequests()).toEqual(["close", "close"]);

    logic.handleSidebarPanelChange({ isVisible: false, widthPx: 380 });
    const before = panelRequests().length;
    app.runCommand("open");
    vi.advanceTimersByTime(2_000);
    expect(panelRequests()).toHaveLength(before + 1);

    app.runCommand("open");
    logic.handleSidebarPanelChange({ isVisible: true, widthPx: 380 });
    vi.advanceTimersByTime(10_000);
    expect(panelRequests().slice(before + 1)).toEqual(["open"]);
  });
});

describe("MobileSidebarPageLogic view", () => {
  it("counts the wait for a surface from the last command", async () => {
    const { app, logic, panelRequests } = await openMobileSidebar();
    vi.useFakeTimers();
    app.runCommand("open");
    vi.advanceTimersByTime(9_000);
    app.runCommand("search");
    vi.advanceTimersByTime(9_999);
    expect(panelRequests()).toEqual(["close"]);
    vi.advanceTimersByTime(1);
    expect(panelRequests()).toEqual(["close", "close"]);

    app.runCommand("open");
    await logic.cleanup();
    vi.advanceTimersByTime(10_000);
    expect(panelRequests()).toEqual(["close", "close"]);
  });

  it("sends no side panel request before the width is known", async () => {
    const { app, panelRequests } = await openMobileSidebar({ layout: "side" });
    vi.useFakeTimers();
    app.runCommand("open");
    vi.advanceTimersByTime(10_000);
    expect(panelRequests()).toEqual([]);
  });

  it("reads the page content again only when the sidebar opens", async () => {
    const sidebar = await openMobileSidebar();
    const { app, logic } = sidebar;
    await openResolvedPage(sidebar);
    app.startPageHelper();
    await settle();
    const contentReads = () =>
      app.pageHelperCalls.filter(
        ({ method }) => method === "extractPageContent",
      ).length;
    const before = contentReads();
    await sidebar.mountSidebar(true);
    expect(contentReads()).toBe(before + 1);
    logic.handleSidebarPanelChange({ isVisible: true, widthPx: 400 });
    await settle();
    expect(contentReads()).toBe(before + 1);
  });

  it("tells the app that it listens, and the side width once it is known", async () => {
    const { app, logic } = await openMobileSidebar({ layout: "side" });
    expect(app.messages).toEqual([{ type: "MEMEX_MOBILE_SIDEBAR_READY" }]);
    logic.handleSidebarPanelChange({ isVisible: true, widthPx: 420 });
    logic.handleSidebarPanelChange({ isVisible: true, widthPx: 420 });
    expect(app.messages.slice(1)).toEqual([
      {
        type: "MEMEX_MOBILE_SIDEBAR_PANEL",
        request: "open",
        layout: "side",
        sideWidthPx: 420,
      },
    ]);
  });

  it("closes the sidebar when the app closed the panel", async () => {
    const { app, events } = await openMobileSidebar();
    app.send({ type: "MEMEX_MOBILE_SIDEBAR_PANEL", request: "close" });
    expect(events).toEqual([{ type: "sidebarClose" }]);
  });

  it("stops listening after cleanup and fails the waiting page calls", async () => {
    const { app, events, globalLogic, logic } = await openMobileSidebar({
      remote: {
        pageInteractions: {
          getContentInfoByExternalId: () => new Promise(() => {}),
        },
      },
    });
    app.openPage({ url: PAGE_URL, documentKey: "document-1" });
    const call = app.callFromPage("pageInteractions", "generateContentId");
    const failure = expect(call).rejects.toThrow("The page changed");
    await logic.cleanup();
    await failure;
    logic.handleSidebarPanelChange({ isVisible: false, widthPx: 380 });
    app.runCommand("open");
    app.openPage({ url: `${PAGE_URL}/2`, documentKey: "document-2" });
    await settle();
    expect(events).toEqual([]);
    expect(globalLogic.state.currentContentEntity).toBeUndefined();
  });
});

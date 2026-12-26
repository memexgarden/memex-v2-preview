// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { ASK_INSTANT_EXECUTE_FALLBACK_PROMPT } from "@/features/dashboard/types";
import { createSidebar, PAGE_ID, SELECTOR_ID } from "./test-sidebar";

vi.mock("./dashboard-surface", () => ({
  preloadSidebarDashboard: vi.fn(),
}));

describe("SidebarLogic Dashboard event queue", () => {
  it("keeps Dashboard events until the sidebar Dashboard is ready, then sends them in order", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "notes",
      notesContentEntityId: PAGE_ID,
      initialEditNoteId: SELECTOR_ID,
    });
    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "search",
      searchQuery: "moloch",
    });

    expect(sidebar.logic.state.mode).toBe("sidebar");
    expect(sidebar.logic.state.tab).toBe("search");
    expect([...sidebar.logic.state.visitedTabs]).toEqual(["notes", "search"]);
    expect(sidebar.eventsOfType("showNotes")).toEqual([]);
    expect(sidebar.globalLogic.setSidebarOpen).toHaveBeenLastCalledWith(true);

    await sidebar.dashboardReady();

    const dashboardEvents = sidebar.emitted.filter(
      (event) =>
        event.type === "showNotes" || event.type === "dashboardRouteRequested",
    );
    expect(dashboardEvents).toEqual([
      {
        type: "showNotes",
        contentEntityId: PAGE_ID,
        initialEditNoteId: SELECTOR_ID,
        sourceContext: undefined,
      },
      {
        type: "dashboardRouteRequested",
        route: "search",
        queryMode: "search",
        searchQuery: "moloch",
      },
    ]);

    await sidebar.events.emit({ type: "sidebarOpen", route: "notes" });
    expect(sidebar.eventsOfType("showNotes")).toHaveLength(2);
  });

  it("gives the first editor request to the Dashboard as its initial batch", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "notes",
      initEditor: { "memex-reference": { contentId: PAGE_ID } },
      selectorReferenceRouting: "new-note",
    });

    const mention = {
      type: "dashboardMentionRequested",
      target: "notes",
      contentEntityId: PAGE_ID,
      contentEntity: sidebar.globalState.contentEntities[PAGE_ID],
      routing: "new-note",
      editorId: undefined,
      initialEditNoteId: undefined,
      sourceContext: undefined,
    };
    expect(sidebar.logic.state.mode).toBe("sidebar");
    expect(sidebar.logic.state.initialDashboardEventBatch).toEqual({
      id: 1,
      events: [mention],
    });
    expect(sidebar.eventsOfType("dashboardMentionRequested")).toEqual([]);

    await sidebar.dashboardReady();

    expect(sidebar.logic.state.initialDashboardEventBatch).toBeUndefined();
    expect(sidebar.eventsOfType("dashboardMentionRequested")).toEqual([]);
  });

  it("numbers the initial batches again after the sidebar reconnects", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const editorRequest = {
      type: "sidebarOpen" as const,
      route: "notes" as const,
      initEditor: { "memex-reference": { contentId: PAGE_ID } },
    };
    await sidebar.events.emit(editorRequest);
    await sidebar.logic.setMode("default", {
      state: { initialDashboardEventBatch: undefined },
    });
    await sidebar.events.emit(editorRequest);
    expect(sidebar.logic.state.initialDashboardEventBatch?.id).toBe(2);

    sidebar.logic.disconnect();
    expect(sidebar.logic.state.initialDashboardEventBatch).toBeUndefined();
    sidebar.logic.connect();
    await sidebar.events.emit(editorRequest);

    expect(sidebar.logic.state.initialDashboardEventBatch?.id).toBe(1);
  });

  it("forgets queued events and the ready Dashboard when the sidebar disconnects", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.dashboardReady();
    sidebar.logic.disconnect();
    sidebar.logic.connect();

    await sidebar.events.emit({ type: "sidebarOpen", route: "notes" });
    expect(sidebar.eventsOfType("showNotes")).toEqual([]);

    await sidebar.dashboardReady();
    expect(sidebar.eventsOfType("showNotes")).toHaveLength(1);
  });

  it("opens the sidebar with an editor command that comes while it is closed", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const command = {
      type: "editorCommandRequested" as const,
      target: "agent-chat" as const,
      command: { type: "insertText", text: "moloch" },
    };

    await sidebar.events.emit(command as never);

    expect(sidebar.logic.state.mode).toBe("sidebar");
    expect(sidebar.logic.state.setForceOpen).toBeUndefined();
    expect(sidebar.logic.state.initialDashboardEventBatch).toEqual({
      id: 1,
      events: [command],
    });
  });

  it("preloads the Dashboard for settings without opening the sidebar", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "settings",
      settingsSearchQuery: "theme",
      forceOpen: true,
    });

    expect(
      sidebar.uiCapabilities.dashboard.preloadSettings,
    ).toHaveBeenCalledWith(sidebar.bgModules.errorHandling);
    expect(sidebar.logic.state.mode).toBe("default");
    expect(sidebar.logic.state.setForceOpen).toBeUndefined();
    expect(sidebar.logic.state.isDashboardRuntimePreloaded).toBe(true);
    expect(sidebar.eventsOfType("dashboardRouteRequested")).toEqual([]);

    await sidebar.dashboardReady();

    expect(sidebar.eventsOfType("dashboardRouteRequested")).toEqual([
      {
        type: "dashboardRouteRequested",
        route: "settings",
        settingsSearchQuery: "theme",
      },
    ]);
  });

  it("closes the tag picker when it sends Dashboard events", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.logic.openTagPicker();
    expect(sidebar.logic.state.isTagPickerOpen).toBe(true);

    await sidebar.events.emit({ type: "sidebarOpen", route: "notes" });

    expect(sidebar.logic.state.isTagPickerOpen).toBe(false);
  });
});

describe("SidebarLogic sidebarOpen routing", () => {
  it("opens another mode without the Dashboard", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    await sidebar.events.emit({ type: "sidebarOpen", mode: "ribbon" });

    expect(sidebar.logic.state.mode).toBe("ribbon");
    expect(sidebar.logic.state.hasSidebarBeenOpened).toBe(false);
  });

  it("opens Ask for the summarize tab", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.dashboardReady();

    await sidebar.events.emit({
      type: "sidebarOpen",
      tab: "summarize",
      threadId: "thread-1",
      forceOpen: true,
    });

    expect(sidebar.logic.state.tab).toBe("agent-chat");
    expect(sidebar.logic.state.queryMode).toBe("ask");
    expect(sidebar.logic.state.setForceOpen).toBe(true);
    expect(sidebar.eventsOfType("dashboardRouteRequested")).toEqual([
      {
        type: "dashboardRouteRequested",
        route: "agent-chat",
        queryMode: "ask",
        agentSessionId: undefined,
        threadId: "thread-1",
        messageId: undefined,
      },
    ]);
  });

  it("shows the reader content in the transcript tab", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.dashboardReady();
    const readerContent = {
      type: "youtube-transcript" as const,
      videoId: "m_Pj7-q_P_Y",
    };

    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "transcript",
      readerContent,
    });

    expect(sidebar.logic.state.tab).toBe("reader");
    expect(sidebar.eventsOfType("dashboardRouteRequested")).toEqual([
      {
        type: "dashboardRouteRequested",
        route: "transcript",
        transcriptContent: readerContent,
      },
    ]);
  });

  it("opens the transcript route for the reader tab", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.dashboardReady();

    await sidebar.events.emit({ type: "sidebarOpen", tab: "reader" });

    expect(sidebar.logic.state.tab).toBe("reader");
    expect(sidebar.eventsOfType("dashboardRouteRequested")).toEqual([
      {
        type: "dashboardRouteRequested",
        route: "transcript",
        transcriptContent: undefined,
      },
    ]);
  });

  it("opens the default tab when the request names none", async () => {
    const sidebar = createSidebar({
      defaultTab: "agent-chat",
      defaultQueryMode: "ask",
    });
    await sidebar.logic.initialize();
    await sidebar.dashboardReady();

    await sidebar.events.emit({ type: "sidebarOpen" });

    expect(sidebar.logic.state.queryMode).toBe("ask");
    expect(sidebar.eventsOfType("dashboardRouteRequested")).toMatchObject([
      { route: "agent-chat", queryMode: "ask" },
    ]);
  });

  it("asks about the reference with the default prompt template", async () => {
    const sidebar = createSidebar();
    sidebar.bgModules.promptTemplates.getCachedPromptTemplates.mockResolvedValue(
      [
        { orderPos: 2, promptText: "Translate this" },
        { orderPos: 1, promptText: "Summarize the key points" },
      ] as never,
    );
    await sidebar.logic.initialize();
    await sidebar.dashboardReady();

    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "agent-chat",
      initEditor: { "memex-reference": { contentId: PAGE_ID } },
      instantExecute: true,
      skipIfAgentThreadExists: true,
    });

    expect(sidebar.eventsOfType("dashboardMentionRequested")).toEqual([
      {
        type: "dashboardMentionRequested",
        target: "agent-chat",
        contentEntityId: PAGE_ID,
        contentEntity: sidebar.globalState.contentEntities[PAGE_ID],
        editorId: undefined,
        routing: undefined,
        threadId: undefined,
        messageId: undefined,
        instantExecute: true,
        instantExecutePrompt: "Summarize the key points",
        skipIfAgentThreadExists: true,
      },
    ]);
  });

  it("asks with the fallback prompt when the templates cannot load, and keeps a given prompt", async () => {
    const sidebar = createSidebar();
    sidebar.bgModules.promptTemplates.getCachedPromptTemplates.mockRejectedValue(
      new Error("Extension context invalidated"),
    );
    await sidebar.logic.initialize();
    await sidebar.dashboardReady();
    const request = {
      type: "sidebarOpen" as const,
      route: "agent-chat" as const,
      initEditor: { "memex-reference": { contentId: PAGE_ID } },
    };

    await sidebar.events.emit({ ...request, instantExecute: true });
    await sidebar.events.emit({
      ...request,
      instantExecute: true,
      instantExecutePrompt: "  What is Moloch?  ",
    });
    await sidebar.events.emit({
      ...request,
      instantExecutePrompt: "Draft only",
    });

    expect(
      sidebar
        .eventsOfType("dashboardMentionRequested")
        .map(
          (event) =>
            (event as { instantExecutePrompt?: string }).instantExecutePrompt,
        ),
    ).toEqual([
      ASK_INSTANT_EXECUTE_FALLBACK_PROMPT,
      "What is Moloch?",
      "Draft only",
    ]);
  });

  it.each([
    {
      name: "opens the notes",
      next: { type: "sidebarOpen", route: "notes" } as const,
      expected: { mode: "sidebar", tab: "notes" },
    },
    {
      name: "closes the sidebar",
      next: { type: "sidebarClose" } as const,
      expected: { mode: "default" },
    },
  ])(
    "does not ask when the user $name before the prompt loads",
    async ({ next, expected }) => {
      const sidebar = createSidebar();
      const templates = Promise.withResolvers<never[]>();
      sidebar.bgModules.promptTemplates.getCachedPromptTemplates.mockReturnValue(
        templates.promise,
      );
      await sidebar.logic.initialize();
      await sidebar.dashboardReady();
      await sidebar.events.emit({ type: "sidebarOpen", route: "search" });

      const asking = sidebar.events.emit({
        type: "sidebarOpen",
        route: "agent-chat",
        initEditor: { "memex-reference": { contentId: PAGE_ID } },
        instantExecute: true,
      });
      await vi.waitFor(() =>
        expect(
          sidebar.bgModules.promptTemplates.getCachedPromptTemplates,
        ).toHaveBeenCalledOnce(),
      );
      await sidebar.events.emit(next);
      templates.resolve([]);
      await asking;

      expect(sidebar.logic.state).toMatchObject(expected);
      expect(sidebar.eventsOfType("dashboardMentionRequested")).toEqual([]);
    },
  );

  it("opens floating only for that request where the page allows it", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();

    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "notes",
      floating: true,
    });
    expect(sidebar.logic.state.isFloating).toBe(true);

    await sidebar.logic.setMode("default");
    await sidebar.events.emit({ type: "sidebarOpen", route: "notes" });
    expect(sidebar.logic.state.isFloating).toBe(false);

    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "notes",
      floating: true,
    });
    await sidebar.logic.setMode("default");
    await sidebar.logic.setMode("sidebar");
    expect(sidebar.logic.state.isFloating).toBe(false);
  });

  it("does not float the sidebar of a host that lays it out", async () => {
    const sidebar = createSidebar({ onHostLayoutUpdate: vi.fn() });
    await sidebar.logic.initialize();

    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "notes",
      floating: true,
    });

    expect(sidebar.logic.state.mode).toBe("sidebar");
    expect(sidebar.logic.state.isFloating).toBe(false);
  });

  it("closes the open sidebar on sidebarClose", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.events.emit({ type: "sidebarOpen", route: "notes" });

    await sidebar.events.emit({ type: "sidebarClose" });

    expect(sidebar.logic.state.mode).toBe("default");
    expect(sidebar.globalLogic.setSidebarOpen).toHaveBeenLastCalledWith(false);
  });
});

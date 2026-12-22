// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DetachedWindowAPI } from "happy-dom";
import { ONBOARDING_MEMEX_WIKIPEDIA_URL } from "@app/common/features/onboarding/constants";
import { getMemexUrl } from "@/utils/memex-url-utils";
import {
  ANNOTATION_ID,
  OTHER_ANNOTATION_ID,
  PAGE_ID,
  SELECTOR_ID,
  USER_ID,
  annotationEntity,
  createSidebar,
  selectorEntity,
} from "./test-sidebar";

declare const happyDOM: DetachedWindowAPI;

vi.mock("@/features/settings/preload-ui", () => ({
  preloadSettingsUI: vi.fn(),
}));
vi.mock("./dashboard-surface", () => ({
  preloadSidebarDashboard: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
});

async function readySidebar(inputs: Parameters<typeof createSidebar>[0] = {}) {
  const sidebar = createSidebar(inputs);
  sidebar.globalState.contentEntities[SELECTOR_ID] = selectorEntity();
  await sidebar.logic.initialize();
  await sidebar.dashboardReady();
  return sidebar;
}

describe("SidebarLogic selector references", () => {
  it("opens the newest own note of the highlight instead of a new note", async () => {
    const sidebar = await readySidebar();
    sidebar.annotations.push(
      annotationEntity({
        id: OTHER_ANNOTATION_ID,
        created_at: "2026-02-01T00:00:00.000Z",
        user_id: "22222222-2222-4222-8222-222222222222",
      }),
      annotationEntity({
        id: "fcad971e-553c-5d3c-99a9-183ad987aa18",
        created_at: "2025-12-01T00:00:00.000Z",
      }),
      annotationEntity(),
    );

    await sidebar.events.emit({
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "new-note",
    });

    expect(sidebar.globalLogic.loadNotesForContentId).not.toHaveBeenCalled();
    expect(sidebar.eventsOfType("showNotes")).toEqual([
      {
        type: "showNotes",
        contentEntityId: PAGE_ID,
        initialEditNoteId: ANNOTATION_ID,
      },
    ]);
    expect(sidebar.logic.state.mode).toBe("sidebar");
  });

  it("loads the notes of the page to find a note of the highlight", async () => {
    const sidebar = await readySidebar();
    sidebar.globalLogic.loadNotesForContentId.mockImplementation(async () => {
      sidebar.annotations.push(annotationEntity());
    });

    await sidebar.events.emit({
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "new-note",
    });

    expect(sidebar.globalLogic.loadNotesForContentId).toHaveBeenCalledWith(
      PAGE_ID,
      true,
    );
    expect(sidebar.eventsOfType("showNotes")).toMatchObject([
      { contentEntityId: PAGE_ID, initialEditNoteId: ANNOTATION_ID },
    ]);
  });

  it("finds the page of a note whose highlight is not cached from the note references", async () => {
    const sidebar = await readySidebar();
    delete sidebar.globalState.contentEntities[SELECTOR_ID];
    sidebar.annotations.push(
      annotationEntity({ reference_content_ids: [SELECTOR_ID] }),
    );
    sidebar.globalState.referencesByContentEntityId[ANNOTATION_ID] = {
      contentEntityIds: [PAGE_ID],
      tagIds: [],
    };

    await sidebar.events.emit({
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "new-note",
    });

    expect(sidebar.eventsOfType("showNotes")).toMatchObject([
      { contentEntityId: PAGE_ID, initialEditNoteId: ANNOTATION_ID },
    ]);
  });

  it("adds the highlight to a new note when its notes cannot load", async () => {
    const sidebar = await readySidebar();
    const error = new Error("Failed to fetch");
    sidebar.globalLogic.loadNotesForContentId.mockRejectedValue(error);

    await sidebar.events.emit({
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "new-note",
    });

    expect(sidebar.errorEvents.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error,
      options: {
        context: "sidebar:resolve-existing-selector-note",
        errorClass: "yellow",
      },
    });
    expect(sidebar.eventsOfType("dashboardMentionRequested")).toEqual([
      {
        type: "dashboardMentionRequested",
        target: "notes",
        contentEntityId: SELECTOR_ID,
        contentEntity: selectorEntity(),
        routing: "new-note",
      },
    ]);
  });

  it("does not report a failed note lookup after the sidebar disconnects", async () => {
    const sidebar = await readySidebar();
    const notes = Promise.withResolvers<undefined>();
    sidebar.globalLogic.loadNotesForContentId.mockReturnValue(notes.promise);

    const handled = sidebar.events.emit({
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "new-note",
    });
    sidebar.logic.disconnect();
    notes.reject(new Error("Failed to fetch"));
    await handled;

    expect(sidebar.globalLogic.loadNotesForContentId).toHaveBeenCalledTimes(1);
    expect(sidebar.errorEvents.emitDetached).not.toHaveBeenCalled();
    expect(sidebar.eventsOfType("dashboardMentionRequested")).toEqual([]);
  });

  it("adds the highlight to the last editor on shift without a note lookup", async () => {
    const sidebar = await readySidebar();
    sidebar.annotations.push(annotationEntity());

    await sidebar.events.emit({
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "new-note",
      shiftKey: true,
    });

    expect(
      sidebar.globalLogic.plugins.highlightAnchoring
        .findAnnotationsBySelectorId,
    ).not.toHaveBeenCalled();
    expect(sidebar.eventsOfType("dashboardMentionRequested")).toMatchObject([
      { contentEntityId: SELECTOR_ID, routing: "last-active-editor" },
    ]);
  });

  it("does not look up a note when the selector is not cached", async () => {
    const sidebar = await readySidebar();
    delete sidebar.globalState.contentEntities[SELECTOR_ID];

    await sidebar.events.emit({
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "new-note",
    });

    expect(sidebar.globalLogic.loadNotesForContentId).not.toHaveBeenCalled();
    expect(sidebar.eventsOfType("dashboardMentionRequested")).toMatchObject([
      { contentEntityId: SELECTOR_ID, contentEntity: undefined },
    ]);
  });
});

describe("SidebarLogic shortcuts", () => {
  it("saves the page and shows the ribbon for a short time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sidebar = await readySidebar({ shortcutSaveRibbonVisibleMs: 1500 });

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "savePage",
    });

    expect(sidebar.globalLogic.savePage).toHaveBeenCalledOnce();
    expect(sidebar.logic.state.savePageState).toBe("success");
    expect(sidebar.logic.state.mode).toBe("ribbon");
    vi.advanceTimersByTime(1499);
    expect(sidebar.logic.state.mode).toBe("ribbon");
    vi.advanceTimersByTime(1);
    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("keeps the ribbon while the tag picker is open, then closes to the mode before the save", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sidebar = await readySidebar({ shortcutSaveRibbonVisibleMs: 1500 });
    await sidebar.logic.setMode("hidden");

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "savePage",
    });
    const opening = sidebar.logic.openTagPicker();
    await vi.advanceTimersByTimeAsync(0);
    await opening;
    expect(sidebar.logic.state.isTagPickerOpen).toBe(true);
    vi.advanceTimersByTime(1500);
    expect(sidebar.logic.state.mode).toBe("ribbon");

    sidebar.logic.closeTagPicker();
    expect(sidebar.logic.state.mode).toBe("hidden");
  });

  it("does not show the ribbon when the page was not saved", async () => {
    const sidebar = await readySidebar();
    sidebar.globalLogic.savePage.mockResolvedValue(false);

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "savePage",
    });

    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("opens the tab import on shift save", async () => {
    const sidebar = await readySidebar();

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "savePage",
      shiftKey: true,
    });

    expect(sidebar.globalLogic.savePage).not.toHaveBeenCalled();
    expect(
      sidebar.globalLogic.showCurrentWindowTabImportOverlay,
    ).toHaveBeenCalledOnce();
  });

  it("opens the tag picker in the ribbon when no save notification takes the tag shortcut", async () => {
    const sidebar = await readySidebar();

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "addTag",
    });

    expect(sidebar.logic.state.mode).toBe("ribbon");
    expect(sidebar.logic.state.isTagPickerOpen).toBe(true);
  });

  it("leaves the tag shortcut to the save notification", async () => {
    const sidebar = await readySidebar();
    sidebar.globalLogic.openSaveNotificationTagPicker.mockReturnValue(true);

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "addTag",
    });

    expect(sidebar.logic.state.mode).toBe("default");
    expect(sidebar.logic.state.isTagPickerOpen).toBe(false);
  });

  it("opens search and completes the search onboarding step on a tutorial page", async () => {
    happyDOM.setURL(ONBOARDING_MEMEX_WIKIPEDIA_URL);
    const sidebar = await readySidebar();

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "search",
    });

    expect(sidebar.logic.state.mode).toBe("sidebar");
    expect(sidebar.logic.state.setForceOpen).toBeUndefined();
    expect(sidebar.eventsOfType("dashboardRouteRequested")).toEqual([
      { type: "dashboardRouteRequested", route: "search", queryMode: "search" },
    ]);
    expect(sidebar.eventsOfType("onboarding_completeSubsteps")).toEqual([
      { type: "onboarding_completeSubsteps", substepIds: ["open-search"] },
    ]);
  });

  it("opens the Dashboard in a tab on shift search", async () => {
    const sidebar = await readySidebar();
    const openTab = vi.fn(async () => undefined);
    sidebar.bgModules.webExtension = { openTab };

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "search",
      shiftKey: true,
    });

    expect(openTab).toHaveBeenCalledWith({ url: getMemexUrl("/dashboard") });
    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("opens the notes and the transcript", async () => {
    const sidebar = await readySidebar();

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "showNotes",
    });
    expect(sidebar.eventsOfType("showNotes")).toEqual([{ type: "showNotes" }]);

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "showTranscript",
    });
    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        route: "transcript",
        mode: "sidebar",
        forceOpen: true,
      },
    ]);
    expect(sidebar.logic.state.tab).toBe("reader");
  });

  it("asks AI about the current page, and closes the floating Ask on the next press", async () => {
    const sidebar = await readySidebar();
    sidebar.globalState.currentContentEntity = PAGE_ID;

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "askAi",
    });

    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        route: "agent-chat",
        tab: "summarize",
        mode: "sidebar",
        forceOpen: true,
        floating: true,
        initEditor: { "memex-reference": { contentId: PAGE_ID } },
        instantExecute: true,
        skipIfAgentThreadExists: true,
      },
    ]);
    await vi.waitFor(() => expect(sidebar.logic.state.tab).toBe("agent-chat"));
    expect(sidebar.logic.state.isFloating).toBe(true);

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "askAi",
    });
    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("lets a signed-in person write the Ask prompt on shift", async () => {
    const sidebar = await readySidebar();
    sidebar.globalState.currentContentEntity = PAGE_ID;
    sidebar.settings.inpageUi.find(
      (item) => item.id === "sidebarMode",
    )!.localConfig = { askAiDisplay: "sidebar" };

    sidebar.logic.openAskAI({ shiftKey: true });

    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        route: "agent-chat",
        tab: "agent-chat",
        mode: "sidebar",
        forceOpen: true,
        floating: false,
        initEditor: { "memex-reference": { contentId: PAGE_ID } },
      },
    ]);
  });

  it("opens an empty Ask when no page is current", async () => {
    const sidebar = await readySidebar();
    sidebar.globalState.user = { id: USER_ID };

    sidebar.logic.openAskAI();

    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        route: "agent-chat",
        mode: "sidebar",
        forceOpen: true,
        floating: true,
      },
    ]);
  });
});

describe("SidebarLogic event errors", () => {
  it("reports a failed event action and tells the user", async () => {
    const sidebar = await readySidebar();
    const error = new Error("Extension context invalidated");
    sidebar.globalLogic.openSaveNotificationTagPicker.mockImplementation(() => {
      throw error;
    });

    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "addTag",
    });

    expect(sidebar.errorEvents.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error,
      options: {
        context: "sidebar-event-shortcutTriggered",
        errorClass: "red",
      },
    });
    expect(sidebar.eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "The sidebar could not complete the action.",
      },
    ]);
  });

  it("reports a failed page save also after the sidebar disconnects", async () => {
    const sidebar = await readySidebar();
    const save = Promise.withResolvers<boolean>();
    sidebar.globalLogic.savePage.mockReturnValue(save.promise);
    const error = new Error("Failed to fetch");

    const handled = sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "savePage",
    });
    sidebar.logic.disconnect();
    save.reject(error);
    await handled;

    expect(sidebar.errorEvents.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error,
      options: {
        context: "sidebar-event-shortcutTriggered",
        errorClass: "red",
      },
    });
  });
});

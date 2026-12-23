// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { DASHBOARD_ACTION_BAR_WIDTH } from "../utils/dashboard-layout-constants";
import { DashboardRouteRequestsLogic } from "./dashboard-route-requests-logic";
import {
  setupDashboardColumnsTest,
  VIEWPORT_WIDTH,
} from "./test-dashboard-columns";

const SURFACE_WIDTH = VIEWPORT_WIDTH - DASHBOARD_ACTION_BAR_WIDTH;
const DEFAULT_SIDE_WIDTH = 500;

const split = {
  initialPrimaryColumn: "search",
  initialSecondaryColumn: "agent-chat",
  initialFocusedColumn: "search",
} as const;

function layoutPatch(
  openRoutes: string[],
  focusedRoute: string,
  sideColumnWidthPercent: number | null = null,
) {
  return { routes: { openRoutes, focusedRoute, sideColumnWidthPercent } };
}

/** The remote calls arrive after the handler that sends them. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  window.history.replaceState(null, "", "/dashboard/search?tab=1#top");
});

describe("Dashboard columns at the start", () => {
  it("mounts both columns of a split layout and then the initial route", async () => {
    const { columns, calls } = await setupDashboardColumnsTest({
      columns: {
        ...split,
        initialFocusedColumn: "agent-chat",
        initialRoute: "notes",
      },
    });
    await settle();

    expect(columns.state).toMatchObject({
      primaryColumn: "search",
      secondaryColumn: "agent-chat",
      askSearchMode: "ask",
      mountedRouteOrder: ["search", "agent-chat", "notes"],
      hasResolvedInitialRoute: true,
      activeSidebarRoute: null,
    });
    expect(columns.isInitialRouteResolved()).toBe(true);
    expect(calls).toEqual([]);
  });

  it("waits for a route when nothing gives the first one", async () => {
    const { columns } = await setupDashboardColumnsTest();

    expect(columns.state.mountedRouteOrder).toEqual([]);
    expect(columns.state.hasResolvedInitialRoute).toBe(false);
    expect(columns.isInitialRouteResolved()).toBe(false);
  });

  it("selects the initial route of the sidebar", async () => {
    const { columns } = await setupDashboardColumnsTest({
      columns: { dashboardContext: "sidebar", initialRoute: "notes" },
    });

    expect(columns.state.activeSidebarRoute).toBe("notes");
  });

  it("saves the layout of a search column opened on mount only once", async () => {
    const { columns, calls, start, stop } = await setupDashboardColumnsTest({
      columns: { opensSearchColumnOnMount: true },
    });
    await settle();
    expect(columns.state.mountedRouteOrder).toEqual(["search"]);
    expect(calls).toEqual([layoutPatch(["search"], "search")]);

    await stop();
    await start();
    await settle();

    expect(calls).toHaveLength(1);
  });

  it("shows the AI chat of the active route again after a restart", async () => {
    const { logic, columns, start, stop } = await setupDashboardColumnsTest({
      columns: split,
      inputs: { initialRoute: "agent-chat" },
    });
    columns.closeUnifiedMode("ask");
    expect(logic.state.showAIChat).toBe(false);

    await stop();
    await start();

    expect(logic.state.showAIChat).toBe(true);
    expect(columns.state.secondaryColumn).toBeNull();
  });

  it("keeps a route that a request opens during the start", async () => {
    const { logic, columns, start } = await setupDashboardColumnsTest({
      columns: { dashboardContext: "sidebar", initialRoute: "agent-chat" },
      inputs: { context: "sidebar", initialRoute: "agent-chat" },
      skipStart: true,
    });
    const requests = new DashboardRouteRequestsLogic({
      dashboardOwner: logic,
      initialInputs: {
        dashboardContext: "sidebar",
        initialRoute: "agent-chat",
        requestedRoute: { id: 1, request: { route: "notes" } },
        handleDashboardRouteRequest: () => {
          columns.activateDashboardRoute("notes");
          logic.setShowNotes(true);
        },
      } as never,
    });
    onTestFinished(() => requests.cleanup());

    await Promise.all([start(), requests.initialize()]);

    expect(columns.state.mountedRouteOrder).toEqual(["agent-chat", "notes"]);
    expect(logic.state).toMatchObject({
      activeRoute: "notes",
      showNotes: true,
      showAIChat: true,
    });
  });

  it("shows one route when a request splits a narrow dashboard during the start", async () => {
    const { logic, columns, calls, start } = await setupDashboardColumnsTest({
      columns: { shouldUseSingleRouteLayout: true },
      skipStart: true,
    });
    const requests = new DashboardRouteRequestsLogic({
      dashboardOwner: logic,
      initialInputs: {
        dashboardContext: "dashboard",
        requestedRoute: { id: 1, request: { route: "agent-chat" } },
        handleDashboardRouteRequest: (
          _request: unknown,
          options?: { syncUrl?: boolean },
        ) => {
          // The URL change of the collapse also asks for its route.
          if (options?.syncUrl === false) return;
          columns.showColumns("agent-chat", "search");
          logic.setActiveRoute("search");
        },
      } as never,
    });
    onTestFinished(() => requests.cleanup());

    await Promise.all([start(), requests.initialize()]);
    await settle();

    expect(columns.state).toMatchObject({
      primaryColumn: "agent-chat",
      secondaryColumn: null,
      askSearchMode: "ask",
    });
    expect(logic.state).toMatchObject({
      activeRoute: "agent-chat",
      showAIChat: true,
    });
    expect(calls).toEqual([
      layoutPatch(["agent-chat"], "agent-chat"),
      { showAIChat: true },
    ]);
  });
});

describe("Dashboard columns that open a route", () => {
  it("mounts routes in the order they first open", async () => {
    const { columns } = await setupDashboardColumnsTest();

    expect(columns.activateDashboardRoute("agent-chat")).toBe(true);
    expect(columns.activateDashboardRoute("search")).toBe(true);
    expect(columns.activateDashboardRoute("agent-chat")).toBe(true);
    // A wide dashboard shows a transcript in an overlay.
    expect(columns.activateDashboardRoute("transcript")).toBe(true);

    expect(columns.state).toMatchObject({
      mountedRouteOrder: ["agent-chat", "search"],
      hasResolvedInitialRoute: true,
      activeSidebarRoute: null,
    });
    expect(columns.isInitialRouteResolved()).toBe(true);
  });

  it("does not open the route again that a hidden sidebar already has", async () => {
    const onSidebarRouteActivated = vi.fn();
    const { columns } = await setupDashboardColumnsTest({
      columns: {
        dashboardContext: "sidebar",
        isSidebarRouteVisible: false,
        onSidebarRouteActivated,
      },
    });

    expect(columns.activateDashboardRoute("transcript")).toBe(true);
    expect(columns.activateDashboardRoute("transcript")).toBe(false);

    expect(onSidebarRouteActivated).toHaveBeenCalledTimes(2);
    expect(columns.state.activeSidebarRoute).toBe("transcript");
    expect(columns.state.mountedRouteOrder).toEqual(["transcript"]);
  });

  it("calls the latest sidebar handler", async () => {
    const latest = vi.fn();
    const { logic, columns, inputs } = await setupDashboardColumnsTest({
      columns: { dashboardContext: "sidebar" },
    });
    logic.receiveInputs({
      ...inputs,
      columns: { ...inputs.columns, onSidebarRouteActivated: latest },
    });

    columns.activateDashboardRoute("notes");

    expect(latest).toHaveBeenCalledTimes(1);
  });

  it("drops the selected route when the sidebar hides and keeps it mounted", async () => {
    const { logic, columns, inputs } = await setupDashboardColumnsTest({
      columns: {
        dashboardContext: "sidebar",
        isSidebarRouteVisible: true,
        initialRoute: "notes",
      },
    });

    logic.receiveInputs({
      ...inputs,
      columns: { ...inputs.columns, isSidebarRouteVisible: false },
    });

    expect(columns.state.activeSidebarRoute).toBeNull();
    expect(columns.state.mountedRouteOrder).toEqual(["notes"]);
  });

  it("clears notes and settings of the previous route outside the sidebar", async () => {
    const { logic, columns } = await setupDashboardColumnsTest();
    logic.openNestedNotes("content-1");
    logic.setShowSettings(true, { preserveNotes: true });
    columns.setIsSettingsOverlayRequested(true);
    columns.setShouldForceNotesRoutePresentation(true);

    columns.clearInactiveRouteStateForRouteSwitch();

    expect(logic.state).toMatchObject({
      showNotes: false,
      showSettings: false,
      notesContentStack: [],
    });
    expect(columns.state).toMatchObject({
      isSettingsOverlayRequested: false,
      shouldForceNotesRoutePresentation: false,
    });
  });

  it("keeps the notes of a sidebar that switches its route", async () => {
    const { logic, columns } = await setupDashboardColumnsTest({
      columns: { dashboardContext: "sidebar" },
    });
    logic.setShowNotes(true);

    columns.clearInactiveRouteStateForRouteSwitch();

    expect(logic.state.showNotes).toBe(true);
  });

  it("saves a single route", async () => {
    const { columns, calls } = await setupDashboardColumnsTest();

    columns.persistSingleDashboardRoute("notes");
    await settle();

    expect(calls).toEqual([layoutPatch(["notes"], "notes")]);
  });
});

describe("Dashboard columns that become one route", () => {
  it("keeps the primary column when the viewport gets narrow", async () => {
    const { logic, columns, calls, inputs } = await setupDashboardColumnsTest({
      columns: {
        ...split,
        initialPrimaryColumn: "agent-chat",
        initialSecondaryColumn: "search",
      },
    });

    logic.receiveInputs({
      ...inputs,
      columns: { ...inputs.columns, shouldUseSingleRouteLayout: true },
    });
    await settle();

    expect(columns.state).toMatchObject({
      primaryColumn: "agent-chat",
      secondaryColumn: null,
      askSearchMode: "ask",
    });
    expect(logic.state).toMatchObject({
      activeRoute: "agent-chat",
      showAIChat: true,
    });
    expect(calls).toEqual([
      layoutPatch(["agent-chat"], "agent-chat"),
      { showAIChat: true },
    ]);
    expect(window.location.pathname).toBe("/dashboard/ask");
  });

  it("shows one route after the handler that split a narrow dashboard", async () => {
    const { logic, columns } = await setupDashboardColumnsTest({
      columns: { shouldUseSingleRouteLayout: true },
    });

    columns.showColumns("agent-chat", "search");
    expect(columns.state.secondaryColumn).toBe("search");
    await Promise.resolve();

    expect(columns.state.secondaryColumn).toBeNull();
    expect(logic.state.activeRoute).toBe("agent-chat");
  });

  it("closes a column and keeps the other one", async () => {
    const { logic, columns, calls } = await setupDashboardColumnsTest({
      columns: split,
    });

    columns.closeUnifiedMode("search");
    await settle();

    expect(columns.state).toMatchObject({
      primaryColumn: "agent-chat",
      secondaryColumn: null,
      askSearchMode: "ask",
    });
    expect(logic.state).toMatchObject({
      showAIChat: true,
      activeRoute: "search",
    });
    expect(calls).toEqual([
      layoutPatch(["agent-chat"], "agent-chat"),
      { showAIChat: true },
    ]);
    expect(window.location.pathname).toBe("/dashboard/ask");

    columns.closeUnifiedMode("ask");
    expect(columns.state.primaryColumn).toBe("agent-chat");
  });
});

describe("Dashboard columns and the URL", () => {
  it("adds the route to the history and tells the listeners", async () => {
    const { columns } = await setupDashboardColumnsTest();
    const onPopState = vi.fn();
    window.addEventListener("popstate", onPopState, { once: true });

    columns.syncDashboardUrl({ route: "agent-chat", secondaryColumn: null });

    expect(window.location.href).toMatch(/\/dashboard\/ask\?tab=1#top$/);
    expect(window.history.state).toEqual({
      memexDashboardRoute: { kind: "single", route: "agent-chat" },
    });
    expect(onPopState).toHaveBeenCalledTimes(1);
  });

  it("keeps both columns in the history of a split layout", async () => {
    const { columns } = await setupDashboardColumnsTest({ columns: split });

    columns.syncDashboardUrl({
      route: "agent-chat",
      secondaryColumn: "agent-chat",
    });

    expect(window.location.pathname).toBe("/dashboard");
    expect(window.history.state).toEqual({
      memexDashboardRoute: {
        kind: "split",
        primaryColumn: "search",
        secondaryColumn: "agent-chat",
        focusedColumn: "agent-chat",
      },
    });
  });

  it.each([
    ["the sidebar", { dashboardContext: "sidebar" }, {}],
    ["the mobile app", { isMobileAppWebView: true }, {}],
    ["another path", { routePathPrefix: "/library" }, {}],
    ["a route opened from the URL", {}, { syncUrl: false }],
  ] as const)(
    "leaves the URL alone for %s",
    async (_name, columnInputs, options) => {
      const { columns } = await setupDashboardColumnsTest({
        columns: columnInputs,
      });

      columns.syncDashboardUrl({
        route: "agent-chat",
        secondaryColumn: null,
        ...options,
      });

      expect(window.location.pathname).toBe("/dashboard/search");
    },
  );
});

describe("Dashboard column widths and sidebars", () => {
  it("saves the share of the side column next to a docked sidebar", async () => {
    const { columns, calls } = await setupDashboardColumnsTest({
      columns: split,
      inputs: {
        initialActiveSidebarState: {
          activeSidebarIsOpen: true,
          activeSidebarMode: "locked",
          activeSidebarWidth: 300,
          activeSidebarPointerHasEnteredOverlay: false,
          activeSidebarShouldAnimate: false,
        },
      },
    });

    columns.persistDashboardSurfaceLayout({
      primaryColumn: "search",
      secondaryColumn: "agent-chat",
      focusedColumn: "search",
    });
    await settle();

    expect(calls).toEqual([
      layoutPatch(
        ["search", "agent-chat"],
        "search",
        DEFAULT_SIDE_WIDTH / (SURFACE_WIDTH - 300),
      ),
    ]);
  });

  it("resizes the side column with the pointer and saves the last width", async () => {
    const { logic, columns, calls } = await setupDashboardColumnsTest({
      columns: { ...split, initialFocusedColumn: "agent-chat" },
    });
    const element = document.createElement("div");
    element.getBoundingClientRect = () =>
      ({ right: 1200, width: 1200 }) as DOMRect;
    const preventDefault = vi.fn();

    columns.startColumnResize({ clientX: 700, preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    columns.setSurfaceStackElement(element);
    columns.startColumnResize({ clientX: 700, preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(columns.state.isResizing).toBe(true);
    expect(logic.state.aiChatWidth).toBe(500);

    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 600 }));
    expect(logic.state.aiChatWidth).toBe(600);
    window.dispatchEvent(new PointerEvent("pointerup"));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 500 }));
    await settle();

    expect(columns.state.isResizing).toBe(false);
    expect(logic.state.aiChatWidth).toBe(600);
    expect(calls).toEqual([
      layoutPatch(["search", "agent-chat"], "agent-chat", 0.5),
    ]);
  });

  it("opens and closes the sidebar overlay", async () => {
    const { logic, columns, calls } = await setupDashboardColumnsTest();
    logic.hideActiveSidebar();

    columns.toggleActiveSidebarOverlay();
    expect(logic.state).toMatchObject({
      activeSidebarIsOpen: true,
      activeSidebarMode: "overlay",
    });
    columns.toggleActiveSidebarOverlay();
    await settle();

    expect(logic.state.activeSidebarIsOpen).toBe(false);
    expect(calls).toEqual([
      { activeSidebar: { isOpen: false, mode: "overlay" } },
    ]);
  });

  it("closes the sidebar preview of a column only after the pointer was in it", async () => {
    const { columns } = await setupDashboardColumnsTest({ columns: split });

    columns.openSecondaryColumnSidebarPreview("search");
    columns.closeSecondaryColumnSidebarOverlayPreview("search");
    expect(columns.state.secondaryColumnSidebarOpenColumn).toBe("search");

    columns.markSecondaryColumnSidebarPointerEntered("search");
    columns.closeSecondaryColumnSidebarOverlayPreview("agent-chat");
    expect(columns.state.secondaryColumnSidebarOpenColumn).toBe("search");
    columns.closeSecondaryColumnSidebarOverlayPreview("search");
    expect(columns.state.secondaryColumnSidebarOpenColumn).toBeNull();

    columns.toggleSecondaryColumnSidebar("agent-chat");
    expect(columns.state.secondaryColumnSidebarOpenColumn).toBe("agent-chat");
    columns.showColumns("agent-chat", "search");
    expect(columns.state.secondaryColumnSidebarOpenColumn).toBeNull();
  });
});

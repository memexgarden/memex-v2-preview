// @vitest-environment jsdom
import { act, cleanup } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLogic } from "@/features/core/logic/use-logic";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import type { DashboardInnerProps } from "../../types";
import { DashboardLogic } from "../dashboard-logic";
import {
  setupDashboardLogicTest,
  testColumnsInputs,
} from "../test-dashboard-logic";
import { getDashboardColumnsInputs } from "./dashboard-columns-inputs";
import { useDashboardRoutes } from "./use-dashboard-routes";

// jsdom has no media queries, and the device info reads one.
vi.stubGlobal("matchMedia", () => ({ matches: false }));

afterEach(cleanup);

/**
 * The routes of a sidebar dashboard with the real Logic classes, wired as
 * `useDashboardInnerRouteState` wires them.
 */
async function renderDashboardRoutes(initial: Partial<DashboardInnerProps>) {
  const { deps, inputs } = await setupDashboardLogicTest({
    skipInitialize: true,
    remote: {
      dashboard: { persistStateCachePatch: async () => undefined },
      settings: { setLocalSetting: async () => undefined },
    },
  });
  type Routes = ReturnType<typeof useDashboardRoutes> & {
    logic: DashboardLogic;
  };
  const latest = {} as { routes: Routes };
  const onRoutes = (routes: Routes) => {
    latest.routes = routes;
  };

  function View({ changes }: { changes: Partial<DashboardInnerProps> }) {
    const props = {
      ...deps,
      ...inputs,
      context: "sidebar",
      deviceInfo: { isMobileAppWebView: false },
      ...initial,
      ...changes,
    } as DashboardInnerProps;
    const columns = getDashboardColumnsInputs({
      props,
      dashboardContext: "sidebar",
      layout: testColumnsInputs,
    });
    const { logic } = useLogic({
      LogicClass: DashboardLogic,
      deps,
      inputs: { ...props, columns },
    });
    const routes = useDashboardRoutes({
      props,
      logic,
      dashboardContext: "sidebar",
      createSelectionController:
        props.uiCapabilities.search.createSelectionController,
      isMobilePhone: false,
      shouldUseSingleRouteLayout: false,
      opensSearchColumnOnMount: columns.opensSearchColumnOnMount,
    });
    useEffect(() => onRoutes({ ...routes, logic }));
    return <output>{routes.columnsState.mountedRouteOrder.join(" ")}</output>;
  }

  let view!: ReturnType<typeof renderInApp>;
  await act(async () => {
    view = renderInApp(<View changes={{}} />);
  });
  return {
    routes: latest.routes,
    shown: () => view.container.textContent,
    change: (changes: Partial<DashboardInnerProps>) =>
      act(async () => view.rerender(<View changes={changes} />)),
    unmount: () => act(async () => view.unmount()),
  };
}

const notesRequest: Partial<DashboardInnerProps> = {
  initialRoute: "agent-chat",
  requestedRoute: { id: 1, request: { route: "notes" } },
};

describe("useDashboardRoutes", () => {
  it("keeps the route that the host requests while the dashboard starts", async () => {
    const { routes, shown } = await renderDashboardRoutes(notesRequest);

    expect(shown()).toBe("agent-chat notes");
    expect(routes.columnsLogic.state.activeSidebarRoute).toBe("notes");
    expect(routes.logic.state).toMatchObject({
      activeRoute: "notes",
      showNotes: true,
      showAIChat: true,
    });
  });

  it("gives changed inputs to the columns", async () => {
    const { routes, change } = await renderDashboardRoutes({
      ...notesRequest,
      isSidebarRouteVisible: true,
    });

    await change({ isSidebarRouteVisible: false });

    expect(routes.columnsLogic.state.activeSidebarRoute).toBeNull();
  });

  it("stops the dashboard and its columns on unmount", async () => {
    const { routes, unmount } = await renderDashboardRoutes(notesRequest);

    await unmount();
    routes.logic.setActiveRoute("search");
    routes.columnsLogic.activateDashboardRoute("search");

    expect(routes.logic.state.activeRoute).toBe("notes");
    expect(routes.columnsLogic.state.mountedRouteOrder).toEqual([
      "agent-chat",
      "notes",
    ]);
  });
});

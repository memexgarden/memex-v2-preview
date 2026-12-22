import { onTestFinished } from "vitest";
import type { DashboardStateCachePatch } from "../state-cache";
import {
  DashboardColumnsLogic,
  type DashboardColumnsInputs,
} from "./dashboard-columns-logic";
import type { DashboardProps } from "./dashboard-logic";
import { setupDashboardLogicTest } from "./test-dashboard-logic";

export const VIEWPORT_WIDTH = 1400;

/**
 * The columns of a wide web dashboard that shows search. `calls` records the
 * layout and local setting writes in the order the dashboard sends them.
 * `inputs` are the inputs it started with.
 * `start` runs the initialization, unless `skipStart` leaves it to the test.
 */
export async function setupDashboardColumnsTest(options?: {
  columns?: Partial<DashboardColumnsInputs>;
  inputs?: Partial<DashboardProps>;
  skipStart?: boolean;
}) {
  const calls: unknown[] = [];
  const { logic } = await setupDashboardLogicTest({
    skipInitialize: true,
    inputs: options?.inputs,
    remote: {
      dashboard: {
        persistStateCachePatch: async (patch: DashboardStateCachePatch) => {
          calls.push(patch);
        },
      },
      settings: {
        setLocalSetting: async (key: string, value: unknown) => {
          calls.push({ [key]: value });
        },
      },
    },
  });
  const inputs: DashboardColumnsInputs = {
    dashboardContext: "dashboard",
    isMobileAppWebView: false,
    isMobilePhone: false,
    viewportWidth: VIEWPORT_WIDTH,
    routePathPrefix: undefined,
    shouldUseSingleRouteLayout: false,
    isSidebarRouteVisible: undefined,
    onSidebarRouteActivated: undefined,
    initialPrimaryColumn: "search",
    initialSecondaryColumn: null,
    initialFocusedColumn: "search",
    initialRoute: undefined,
    opensSearchColumnOnMount: false,
    ...options?.columns,
  };
  const columns = new DashboardColumnsLogic({
    dashboardLogic: logic,
    initialInputs: inputs,
  });
  onTestFinished(() => columns.cleanup());
  const start = () => Promise.all([logic.initialize(), columns.initialize()]);
  const stop = () => Promise.all([logic.cleanup(), columns.cleanup()]);
  if (options?.skipStart !== true) {
    await start();
  }
  return { logic, columns, calls, start, stop, inputs };
}

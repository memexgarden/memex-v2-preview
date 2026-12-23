import type { DashboardStateCachePatch } from "../utils/state-cache";
import type { DashboardColumnsInputs } from "./dashboard-columns-plugin";
import type { DashboardProps } from "./dashboard-logic";
import {
  setupDashboardLogicTest,
  testColumnsInputs,
} from "./test-dashboard-logic";

export const VIEWPORT_WIDTH = testColumnsInputs.viewportWidth;

/**
 * The columns of a wide web dashboard that shows search. `calls` records the
 * layout and local setting writes in the order the dashboard sends them.
 * `inputs` are the inputs the dashboard started with. `start` runs the
 * initialization, unless `skipStart` leaves it to the test.
 */
export async function setupDashboardColumnsTest(options?: {
  columns?: Partial<DashboardColumnsInputs>;
  inputs?: Partial<DashboardProps>;
  skipStart?: boolean;
}) {
  const calls: unknown[] = [];
  const { logic, inputs } = await setupDashboardLogicTest({
    skipInitialize: options?.skipStart,
    inputs: {
      columns: { ...testColumnsInputs, ...options?.columns },
      ...options?.inputs,
    },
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
  const start = () => logic.initialize();
  const stop = () => logic.cleanup();
  return { logic, columns: logic.plugins.columns, calls, start, stop, inputs };
}

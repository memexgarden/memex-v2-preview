import { onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import {
  buildTestUser,
  type GlobalUIHarnessRemote,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { DashboardColumnsInputs } from "./dashboard-columns-plugin";
import { DashboardLogic, type DashboardProps } from "./dashboard-logic";

/** The columns of a wide web dashboard that shows search. */
export const testColumnsInputs: DashboardColumnsInputs = {
  dashboardContext: "dashboard",
  isMobileAppWebView: false,
  isMobilePhone: false,
  viewportWidth: 1400,
  routePathPrefix: undefined,
  shouldUseSingleRouteLayout: false,
  isSidebarRouteVisible: undefined,
  onSidebarRouteActivated: undefined,
  initialPrimaryColumn: "search",
  initialSecondaryColumn: null,
  initialFocusedColumn: "search",
  initialRoute: undefined,
  opensSearchColumnOnMount: false,
};

/**
 * A DashboardLogic on a global UI Logic. The dashboard calls the background
 * modules in `remote` over an RPC transport of its own; a call to another
 * remote function rejects. `deps` and `inputs` are what it is made of.
 * `emitted` collects the UI events of the dashboard.
 */
export async function setupDashboardLogicTest(options?: {
  remote?: GlobalUIHarnessRemote;
  inputs?: Partial<DashboardProps>;
  /** Leaves the Logic before its initialization. */
  skipInitialize?: boolean;
}) {
  const { globalLogic, services, capturedErrors } =
    await setupGlobalUILogicTest({ initialUser: buildTestUser() });
  const rpcTransport = new DirectRpcTransport();
  const disposeRpcServer = createRpcServer(
    rpcTransport,
    Object.fromEntries(
      ["errorHandling", ...Object.keys(options?.remote ?? {})].map((name) => [
        name,
        {
          events: new EventEmitter<unknown>(),
          remoteInterface:
            (options?.remote as Record<string, object> | undefined)?.[name] ??
            {},
        },
      ]),
    ),
  );
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const emitted: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    emitted.push(event);
  });
  const inputs: DashboardProps = {
    events: globalLogic.events,
    uiCapabilities: createAppUICapabilities(),
    columns: testColumnsInputs,
    ...options?.inputs,
  };
  const deps = { services, bgModules, globalLogic };
  const logic = new DashboardLogic({ ...deps, initialInputs: inputs });
  if (options?.skipInitialize !== true) {
    await logic.initialize();
  }

  onTestFinished(async () => {
    await logic.cleanup();
    disposeRpcServer();
    rpcTransport.destroy();
  });

  return { logic, deps, inputs, globalLogic, emitted, capturedErrors };
}

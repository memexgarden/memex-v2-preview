import { onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import type { KindleImportBackgroundEvent } from "@/features/kindle-import/logic/types";
import {
  type GlobalUIHarnessRemote,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import {
  DashboardActionBarLogic,
  type DashboardActionBarProps,
} from "./dashboard-action-bar-logic";

/**
 * A DashboardActionBarLogic on a global UI Logic without a signed-in user.
 * The action bar calls the background modules in `remote` over an RPC
 * transport of its own. `capturedErrors` collects its error reports, and
 * `kindleImportEvents` sends Kindle import background events to it.
 */
export async function setupDashboardActionBarTest(options?: {
  remote?: GlobalUIHarnessRemote;
  inputs?: Partial<DashboardActionBarProps>;
}) {
  const { globalLogic, services, logger } = await setupGlobalUILogicTest({
    remote: {
      globalUI: { getSaveContentBulkImportProgressCache: async () => null },
    },
  });
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const kindleImportEvents = new EventEmitter<KindleImportBackgroundEvent>();
  const remote = (options?.remote ?? {}) as Record<string, object>;
  const rpcTransport = new DirectRpcTransport();
  const disposeRpcServer = createRpcServer(
    rpcTransport,
    Object.fromEntries(
      ["errorHandling", "kindleImport", ...Object.keys(remote)].map((name) => [
        name,
        {
          events:
            name === "errorHandling"
              ? errorHandlingEvents
              : name === "kindleImport"
                ? kindleImportEvents
                : new EventEmitter<unknown>(),
          remoteInterface: remote[name] ?? {},
        },
      ]),
    ),
  );
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const uiCapabilities = createAppUICapabilities();
  const logic = new DashboardActionBarLogic({
    services,
    bgModules,
    globalLogic,
    initialInputs: {
      events: globalLogic.events,
      uiCapabilities,
      ...options?.inputs,
    },
  });
  await logic.initialize();

  onTestFinished(async () => {
    await logic.cleanup();
    disposeRpcServer();
    rpcTransport.destroy();
  });

  return {
    logic,
    globalLogic,
    uiCapabilities,
    capturedErrors,
    logger,
    kindleImportEvents,
  };
}

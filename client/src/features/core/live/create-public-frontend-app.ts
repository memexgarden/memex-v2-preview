import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { AdminUpdateService } from "@/features/self-hosting/services/admin-update-service";
import { createBrowserFileService } from "./create-browser-file-service";
import {
  composeFrontendApp,
  type FrontendAppDependencies,
  type FrontendAppRuntime,
} from "./create-frontend-app";

/** Public/SSR composition performs no session reads and exposes no background API. */
export function createPublicFrontendApp(deps: {
  runtimeConfig: RuntimeConfig;
  logger?: LoggerServiceInterface;
  createConnectInstanceApproval?: FrontendAppDependencies["createConnectInstanceApproval"];
}): FrontendAppRuntime {
  return composeFrontendApp(
    {
      runtimeConfig: deps.runtimeConfig,
      logger: deps.logger ?? new ConsoleLoggerService({ minLevel: "info" }),
      browserFile: createBrowserFileService(),
      adminUpdate: new AdminUpdateService(),
      createConnectInstanceApproval: deps.createConnectInstanceApproval,
    },
    null,
    null,
    {},
  );
}

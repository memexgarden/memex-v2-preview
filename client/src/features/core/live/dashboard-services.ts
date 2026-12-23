import { AppUpdateService } from "@/features/dashboard/services/app-update-service";
import { InPageMcpService } from "@/features/dashboard/services/in-page-mcp-service";
import type { DashboardServices } from "@/features/dashboard/types";
import { NativeWebMcpToolRegistrationService } from "@/features/webmcp/services/native-web-mcp-tool-registration-service";

/** One object for each runtime, so a dashboard Logic can take it in its deps. */
export const dashboardServices: DashboardServices = {
  appUpdate: new AppUpdateService(),
  createInPageMcp: (deps) => new InPageMcpService(deps),
  createWebMcpToolRegistration: ({ document, logger }) =>
    new NativeWebMcpToolRegistrationService({ document, logger }),
};

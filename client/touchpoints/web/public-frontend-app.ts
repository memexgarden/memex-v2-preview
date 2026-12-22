import { createPublicFrontendApp } from "@/features/core/live/create-public-frontend-app";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { ConnectInstanceApprovalBackgroundLogic } from "@/features/auth/logic/connect-instance-approval-background-logic";

export function createPublicWebRuntime(
  runtimeConfig = createAppRuntimeConfig(),
) {
  return createPublicFrontendApp({
    runtimeConfig,
    createConnectInstanceApproval: (authStorage) =>
      new ConnectInstanceApprovalBackgroundLogic({ storage: authStorage }),
  });
}

const browserRuntime =
  typeof window === "undefined" ? null : createPublicWebRuntime();
if (browserRuntime) {
  browserRuntime.start();
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) browserRuntime.dispose();
  });
}
export function getPublicWebRuntime() {
  if (!browserRuntime)
    throw new Error("SSR must supply its request-scoped frontend App");
  return browserRuntime;
}

export function getPublicWebApp() {
  return getPublicWebRuntime().app;
}

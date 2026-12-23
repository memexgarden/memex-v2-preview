import type { App, FrontendAuthService } from "@/features/core/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { StorageModules } from "@/features/core/live/storage/types";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { BrowserErrorCaptureService } from "@/features/core/services/browser-error-capture-service";
import { BrowserConnectionService } from "@/features/connection/services/browser-connection-service";
import { BrowserWindowScrollService } from "@/features/window-scroll/services/browser-window-scroll-service";
import { BrowserPointerTrackingService } from "@/features/ui-environment/services/browser-pointer-tracking-service";
import { BrowserNavigationService } from "@/features/search/services/browser-navigation-service";
import { AuthStorage } from "@/features/auth/storage/auth-storage";
import type { ConnectInstanceApprovalBackgroundRemoteInterface } from "@/features/auth/logic/types";

export interface FrontendAppDependencies {
  storage: Partial<StorageModules>;
  background: BackgroundModuleRemoteInterfaces;
  auth: FrontendAuthService | null;
  logger: LoggerServiceInterface;
  runtimeConfig: RuntimeConfig;
  browserFile: App["services"]["browserFile"];
  /** The instance that the other Services of this runtime use. */
  adminUpdate: App["services"]["adminUpdate"];
  /**
   * Only the web app has the connect page that approves an instance, so only
   * the web app gives this. Other runtimes do not bundle the approval.
   */
  createConnectInstanceApproval?: (
    authStorage: AuthStorage,
  ) => ConnectInstanceApprovalBackgroundRemoteInterface;
}

export interface FrontendAppRuntime {
  app: App;
  /** Browser roots start once after composition; SSR never calls start. */
  start(): void;
  dispose(): void;
}

/** Compose once per runtime/session from existing modules, never during render. */
export function createFrontendApp(
  deps: FrontendAppDependencies,
): FrontendAppRuntime {
  return composeFrontendApp(deps, deps.background, deps.auth, deps.storage);
}

export function composeFrontendApp(
  deps: Pick<
    FrontendAppDependencies,
    | "logger"
    | "runtimeConfig"
    | "browserFile"
    | "adminUpdate"
    | "createConnectInstanceApproval"
  >,
  background: App["api"]["background"],
  auth: App["services"]["auth"],
  storage: App["storage"],
): FrontendAppRuntime {
  const errorCapture = new BrowserErrorCaptureService();
  const authStorage =
    storage.auth ??
    new AuthStorage({
      sessionStorage:
        typeof window === "undefined" ? null : window.sessionStorage,
      localStorage: typeof window === "undefined" ? null : window.localStorage,
    });
  const app: App = {
    storage: storage.auth ? storage : { ...storage, auth: authStorage },
    migrationSupportUrl: import.meta.env?.VITE_MIGRATION_SUPPORT_URL?.trim(),
    services: {
      logger: deps.logger,
      runtimeConfig: deps.runtimeConfig,
      auth,
      errorCapture,
      connection: new BrowserConnectionService(),
      windowScroll: new BrowserWindowScrollService(),
      browserFile: deps.browserFile,
      pointerTracking: new BrowserPointerTrackingService(),
      browserNavigation: new BrowserNavigationService(),
      adminUpdate: deps.adminUpdate,
    },
    api: {
      background,
      connectInstanceApproval:
        deps.createConnectInstanceApproval?.(authStorage) ?? null,
    },
  };
  // Consume immediately: gallery-only adoption has no history repository.
  const stopCapture = errorCapture.listen((event) => {
    if (event.type !== "capture") return;
    const { report } = event;
    const level = report.level === "warning" ? "warn" : report.level;
    deps.logger[level](report.title, {
      message: report.message,
      key: report.key,
      details: report.details,
    });
  });
  let stopBrowserCapture: (() => void) | undefined;
  let disposed = false;
  return {
    app,
    start() {
      if (disposed) throw new Error("Cannot start a disposed frontend App");
      stopBrowserCapture ??= errorCapture.start();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopBrowserCapture?.();
      stopCapture();
    },
  };
}

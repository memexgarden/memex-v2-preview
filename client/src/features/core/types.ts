import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { StorageModules } from "@/features/core/live/storage/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ErrorCaptureServiceInterface } from "./services/types";
import type { ConnectionServiceInterface } from "@/features/connection/services/types";
import type { AppAuthServiceInterface } from "@/features/auth/services/types";
import type { WindowScrollServiceInterface } from "@/features/window-scroll/services/types";
import type {
  BrowserFileServiceInterface,
  PointerTrackingServiceInterface,
} from "@/features/ui-environment/services/types";
import type { BrowserNavigationServiceInterface } from "@/features/search/services/types";
import type { AdminUpdateServiceInterface } from "@/features/self-hosting/services/types";
import type { ConnectInstanceApprovalBackgroundRemoteInterface } from "@/features/auth/logic/types";

/** Existing auth capabilities; public compositions have no auth runtime. */
export type FrontendAuthService = Pick<
  AppAuthServiceInterface,
  "getCurrentSession" | "getCurrentUser" | "onAuthStateChanged" | "signOut"
>;

export interface App {
  storage: Partial<StorageModules>;
  migrationSupportUrl?: string;
  services: {
    logger: LoggerServiceInterface;
    errorCapture: ErrorCaptureServiceInterface;
    runtimeConfig: RuntimeConfig;
    auth: FrontendAuthService | null;
    connection: ConnectionServiceInterface;
    windowScroll: WindowScrollServiceInterface;
    browserFile: BrowserFileServiceInterface;
    pointerTracking: PointerTrackingServiceInterface;
    browserNavigation: BrowserNavigationServiceInterface;
    adminUpdate: AdminUpdateServiceInterface;
  };
  api: {
    background: BackgroundModuleRemoteInterfaces | null;
    /** Only the web app has it, for its connect page. */
    connectInstanceApproval: ConnectInstanceApprovalBackgroundRemoteInterface | null;
  };
  /**
   * The template API client sends access events on `apiAccessEvents` and
   * write changes on `apiChangeEvents`. The Memex App omits these channels.
   */
  apiAccessEvents?: never;
}

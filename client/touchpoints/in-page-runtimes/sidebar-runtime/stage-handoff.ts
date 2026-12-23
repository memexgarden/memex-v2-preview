import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import type { MobilePageHelperHost } from "../page-helper/bridge";
import type { MobilePageHelperSidebarOpener } from "@/features/in-page-ui/ui/page-helper/types";
import type { Mount } from "@/features/in-page-ui/ui/shadow-dom-container";
import type { RpcTransport } from "@/features/web-extension-rpc/utils/web-extension-rpc";

/**
 * What the core stage leaves on `globalThis.__memexSidebarRuntimeStage1` for
 * the page tools stage (`drawer.tsx`): the relay to the sidebar view, the
 * bridge host and the styled shadow root.
 */
export interface SidebarRuntimeStage1Handoff {
  /** RPC over the app's relay to the sidebar view. */
  transport: RpcTransport;
  /** Reports to the app's error reporting. */
  errorHandling: ErrorHandlingServiceInterface;
  pageHelperHost: MobilePageHelperHost;
  sidebar: MobilePageHelperSidebarOpener;
  /**
   * The core stage's styled shadow host. The page tools render into a new
   * container in its shadow root; the host stays until `cleanup()`.
   */
  shadowMount: Pick<Mount, "host" | "shadow">;
  runtimeVersion?: string;
  pageToolsStatus: "idle" | "loading" | "mounted";
  /** Set by the page tools stage once it runs. */
  pageTools: {
    globalLogic: ContentScriptGlobalUILogic;
    cleanup(): Promise<void>;
  } | null;
  /** The page changed its URL without a reload. */
  handleUrlChanged(url: string): void;
  /** Removes the page helper completely. */
  cleanup(): Promise<void>;
}

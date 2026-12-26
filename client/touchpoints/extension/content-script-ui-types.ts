import type { CSContextType } from "@/features/core/live/content-script/types";
import type {
  InPageStandbyHandoff,
  StandbyTriggerHandoff,
} from "@/features/in-page-ui/types";
import type { Mount } from "@/features/in-page-ui/ui/shadow-dom-mount";

export interface MountedInPageUi {
  dispose(): void | Promise<void>;
  version?: string | null;
}

export interface ContentScriptUiMountContext extends Omit<
  CSContextType,
  "globalState" | "shadowRoot"
> {
  mount: Mount;
  shadowRoot: ShadowRoot;
  onSidebarReady?: () => void;
  standbyTrigger?: StandbyTriggerHandoff;
}

export interface ContentScriptHotReloadControls {
  reloadUi(reason: string): Promise<{
    status: "ok" | "failed";
    version: string | null;
  }>;
  handleReloadError(error: unknown): void;
  getCurrentUiVersion(): string | null;
  getFailedUiVersion(): string | null;
}

export interface ContentScriptMainOptions {
  mountUi(
    context: ContentScriptUiMountContext,
  ): Promise<MountedInPageUi> | MountedInPageUi;
  setupHotReload?(
    controls: ContentScriptHotReloadControls,
  ): (() => void) | void;
  tolerateInitialUiMountFailure?: boolean;
  /** The standby that loaded this UI, on a page that started without it. */
  standby?: InPageStandbyHandoff;
}

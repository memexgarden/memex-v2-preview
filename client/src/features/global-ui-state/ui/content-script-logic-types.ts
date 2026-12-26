import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ContentScriptServices } from "@/features/core/live/services/content-script/types";
import type { InPageStandbyHandoff } from "@/features/in-page-ui/types";
import type { ExtUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { ExtGlobalUIState } from "./base-global-ui-logic";
import type {
  ExtUIDependencies,
  ExtUIPlugins,
  ExtUIProps,
} from "./global-ui-logic-types";

export interface ContentScriptGlobalUIState extends ExtGlobalUIState {
  tabId: number | null;
  tabLoadState: TaskState;
  csLoadState: TaskState;
  csLoadError?: string;
  refreshState: TaskState;
  refreshError: string | null;
  pageReadyForStorageOps: boolean;
  shadowRoot?: ShadowRoot;
  kindleImportLoginCompleteOverlay?: {
    displayMode?: "onboarding" | "popup";
    lastSyncAt?: string | null;
    marketplaceDomain?: string;
  } | null;
  kindleImportNotebookSyncButton?: {
    lastSyncAt?: string | null;
    marketplaceDomain?: string;
    notice?: string | null;
    status?: "pristine" | "running" | "success" | "error";
    syncsPerDay: number;
  } | null;
}

export interface ContentScriptPlugins extends ExtUIPlugins {}

export interface Dependencies extends ExtUIDependencies {
  /** The content script builds the site logic too. */
  services: ContentScriptServices;
  /**
   * The capabilities of the host's in-page UI. The hover bubbles of shared
   * highlights render profile cards with them; without them they show
   * static avatars. The host gives them so this Logic does not load the
   * whole app UI.
   */
  uiCapabilities?: ExtUICapabilities;
}

export interface Props extends ExtUIProps {
  // TODO: Figure out better way to do this
  /** @deprecated */
  unmountContentScript: () => void;
  /** The saved status that the standby read before this UI loaded. */
  takePageStatus?: InPageStandbyHandoff["takePageStatus"];
}

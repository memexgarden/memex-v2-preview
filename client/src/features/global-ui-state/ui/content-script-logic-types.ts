import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ContentScriptServices } from "@/features/core/live/services/content-script/types";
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
  /**
   * The mobile page helper on a third-party page: no session and no
   * background of its own. It skips the global and page loads, gets its
   * state pushed from the sidebar view through the page helper bridge
   * and leaves the credits check to the sidebar view and the server.
   */
  pageHelperMode?: boolean;
}

export interface Props extends ExtUIProps {
  // TODO: Figure out better way to do this
  /** @deprecated */
  unmountContentScript: () => void;
}

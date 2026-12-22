import { useSidebarPageContext } from "./use-sidebar-page-context";
import { useSidebarLogicAndSettings } from "./use-sidebar-logic-and-settings";
import { useSidebarTranscriptAndPointerEffects } from "./use-sidebar-transcript-and-pointer-effects";
import { resolveSidebarDisplayState } from "./sidebar-display-state";
import { useSidebarActionRibbonModel } from "./use-sidebar-action-ribbon-model";
import { createSidebarOverlayRenderers } from "./sidebar-overlay-renderers";
import { useSidebarMobileBrowserState } from "./use-sidebar-mobile-browser-state";
import { buildSidebarSurfaceContent } from "./sidebar-surface-content";
import { SidebarSurfaces } from "./sidebar-surfaces";
import { type FC, type ReactNode } from "react";
import { type PhoneShellHostAdapter } from "@/features/in-page-ui/phone-shell/ui";

/** Owns Sidebar browser subscriptions and lifecycle cleanup. */

import type {
  MobileBrowserNavigationControls,
  SidebarRuntimeRenderMode,
} from "@/features/in-page-ui/sidebar-runtime/types";
export { SIDEBAR_MIN_WIDTH } from "./sidebar-constants";
export type { ButtonConfig, ButtonContext } from "./sidebar-button-config";
import { SidebarLogicDependencies } from "./logic-state";

// The sidebar subscribes to the global state it shows, so callers do not pass it.
export interface Props extends Omit<SidebarLogicDependencies, "globalState"> {
  portalRoot?: HTMLElement;
  defaultSidebarMode?: "overlay" | "sideBySide";
  useDocumentFlowSidepanel?: boolean;
  hideDashboardSidebarCloseAction?: boolean;
  suppressLoadStateReinitialize?: boolean;
  forceMobileSidebarLayout?: boolean;
  forceDesktopSidebarLayout?: boolean;
  renderMode?: SidebarRuntimeRenderMode;
  mobileBrowserNavigation?: MobileBrowserNavigationControls;
  phoneShellAdapter?: PhoneShellHostAdapter;
  showContentLoadingState?: boolean;
  onMobileUiReady?: () => void;
  onSidebarReady?: () => void;
  onMobileActionSidebarHiddenChange?: (isHidden: boolean) => void;
  /**
   * For a host that shows the sidebar in a panel of its own (the mobile
   * sidebar view): whether a sidebar surface shows, and the sidebar width.
   */
  onPanelVisibilityChange?: (panel: {
    isVisible: boolean;
    widthPx: number;
  }) => void;
  dashboardHeaderActions?: ReactNode;
}

// SIDEBAR_MIN_WIDTH is exported from ./sidebar-constants above.

export const Sidebar: FC<Props> = (props: Props) => {
  const page = useSidebarPageContext(props);
  const logics = useSidebarLogicAndSettings(props, page);
  const transcript = useSidebarTranscriptAndPointerEffects(page, logics);
  const display = resolveSidebarDisplayState(props, page, logics);
  const ribbon = useSidebarActionRibbonModel(
    props,
    page,
    logics,
    transcript,
    display,
  );
  const overlays = createSidebarOverlayRenderers(props, page, logics, ribbon);
  const mobile = useSidebarMobileBrowserState(props, page, logics, display);
  const surface = buildSidebarSurfaceContent(
    props,
    page,
    logics,
    transcript,
    display,
    ribbon,
    mobile,
  );

  return (
    <SidebarSurfaces
      props={props}
      page={page}
      logics={logics}
      transcript={transcript}
      display={display}
      ribbon={ribbon}
      overlays={overlays}
      mobile={mobile}
      surface={surface}
    />
  );
};

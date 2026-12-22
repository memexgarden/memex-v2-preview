import type { Props } from ".";
import type { SidebarPageContext } from "./use-sidebar-page-context";
import type { SidebarLogicAndSettings } from "./use-sidebar-logic-and-settings";
import { SIDEBAR_MIN_WIDTH } from "../../utils/sidebar-constants";
import { resolveSidebarMode } from "../../utils/sidebar-mode";
import { isTwitterTimelineHost } from "@/features/core/utils/twitter-timeline-url";

export const resolveSidebarDisplayState = (
  props: Props,
  page: SidebarPageContext,
  logics: SidebarLogicAndSettings,
) => {
  const {
    pageLocation,
    useMobileActionBarLayout,
    shouldUseSideBySideMobileBrowserLayout,
  } = page;
  const {
    state,
    isObsidianHost,
    sidebarModeSetting,
    configuredSidebarMode,
    optimisticSidebarMode,
  } = logics;

  const sidebarMinWidth = SIDEBAR_MIN_WIDTH;
  const sidebarWidth = Math.max(
    sidebarMinWidth,
    (sidebarModeSetting?.localConfig as { sidebarWidth?: number })
      ?.sidebarWidth ?? sidebarMinWidth,
  );
  const effectiveWidth = Math.min(
    state.width ?? props.initialWidth ?? sidebarWidth,
    props.maxWidth ?? Infinity,
  );
  const sidebarMode = resolveSidebarMode({
    shouldUseSideBySideMobileBrowserLayout,
    useMobileActionBarLayout,
    optimisticSidebarMode,
    defaultSidebarMode: props.defaultSidebarMode,
    configuredSidebarMode,
  });
  const displayMode: "overlay" | "sidepanel" =
    sidebarMode === "sideBySide" ? "sidepanel" : "overlay";
  const shouldForceTwitterOverlay = isTwitterTimelineHost();
  const isFloating =
    state.isFloating && !useMobileActionBarLayout && !isObsidianHost;
  const effectiveDisplayMode: "overlay" | "sidepanel" =
    shouldUseSideBySideMobileBrowserLayout
      ? "sidepanel"
      : isFloating || useMobileActionBarLayout || shouldForceTwitterOverlay
        ? "overlay"
        : displayMode;
  const isContentViewerRoute = pageLocation.isContentViewerRoute;
  const shouldUseDocumentFlowSidepanel =
    props.useDocumentFlowSidepanel === true &&
    effectiveDisplayMode === "sidepanel" &&
    !useMobileActionBarLayout &&
    !isObsidianHost;
  const shouldPreventReaderSidebarEscapeClose = shouldUseDocumentFlowSidepanel;

  return {
    sidebarMinWidth,
    effectiveWidth,
    isFloating,
    effectiveDisplayMode,
    isContentViewerRoute,
    shouldUseDocumentFlowSidepanel,
    shouldPreventReaderSidebarEscapeClose,
  };
};

export type SidebarDisplayState = ReturnType<typeof resolveSidebarDisplayState>;

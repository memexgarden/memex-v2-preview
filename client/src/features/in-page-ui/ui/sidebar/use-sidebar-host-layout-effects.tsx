import { useEffect, useLayoutEffect } from "react";
import {
  captureTwitterTimelineScrollAnchor,
  scheduleTwitterTimelineScrollAnchorRestore,
} from "@/features/social-media/utils/timeline-scroll-anchor";
import type { SidebarLogicDependencies } from "./logic-state";
import type { Mode, SidebarLogic } from "./sidebar-logic";

export const useSidebarHostLayoutSync = ({
  logic,
  effectiveDisplayMode,
  isStandardSidebarOpen,
  effectiveWidth,
  mode,
}: {
  logic: SidebarLogic;
  effectiveDisplayMode: "overlay" | "sidepanel";
  isStandardSidebarOpen: boolean;
  effectiveWidth: number;
  mode: Mode;
}) => {
  // Effect: host page layout and the X timeline scroll position, kept in step with the sidebar's display mode and width.
  useLayoutEffect(() => {
    const twitterTimelineScrollAnchor = captureTwitterTimelineScrollAnchor();
    logic.updateHostLayout(effectiveDisplayMode, effectiveWidth);
    return scheduleTwitterTimelineScrollAnchorRestore(
      twitterTimelineScrollAnchor,
    );
  }, [
    logic,
    effectiveDisplayMode,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a change of mode or of the open sidebar moves the page
    isStandardSidebarOpen,
    effectiveWidth,
    mode,
  ]);
};

export const useAccountMenuPreload = ({
  shouldRenderPhoneShellBars,
  canOpenAccountMenuPopup,
  preloadAccountMenu,
}: {
  shouldRenderPhoneShellBars: boolean;
  canOpenAccountMenuPopup: boolean;
  preloadAccountMenu: SidebarLogicDependencies["uiCapabilities"]["accountMenu"]["preloadAccountMenu"];
}) => {
  // Effect: warm the account menu module for the current layout.
  useEffect(() => {
    if (shouldRenderPhoneShellBars) void preloadAccountMenu("sheet");
    else if (canOpenAccountMenuPopup) void preloadAccountMenu("popup");
  }, [shouldRenderPhoneShellBars, canOpenAccountMenuPopup, preloadAccountMenu]);
};

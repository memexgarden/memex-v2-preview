import { useEffect } from "react";
import {
  MOBILE_BROWSER_ACTION_SIDEBAR_WIDTH_PX,
  MOBILE_BROWSER_HEADER_HEIGHT_PX,
} from "@/features/mobile-browser/ui/mobile-browser-bridge";
import type { SidebarLogicDependencies } from "./logic-state";
import {
  snapshotInlineStyle,
  restoreInlineStyle,
} from "./sidebar-inline-style";

const MOBILE_DASHBOARD_ACTION_BAR_WIDTH =
  MOBILE_BROWSER_ACTION_SIDEBAR_WIDTH_PX;

const resolveMobileBrowserPageScale = (
  viewportWidth: number,
  sidebarWidth: number,
): number => {
  if (viewportWidth <= 0 || sidebarWidth <= 0) {
    return 1;
  }

  return Math.max(0, (viewportWidth - sidebarWidth) / viewportWidth);
};

export const useMobileActionSidebarVisibilityBridge = ({
  isMobileBrowser,
  shouldSyncMobileActionSidebarVisible,
  mobileActionSidebarBridge,
}: {
  isMobileBrowser: boolean;
  shouldSyncMobileActionSidebarVisible: boolean;
  mobileActionSidebarBridge: SidebarLogicDependencies["services"]["mobileActionSidebarBridge"];
}) => {
  // Effect: native bridge message that keeps the mobile app's action sidebar visibility in step.
  useEffect(() => {
    if (!isMobileBrowser) {
      return;
    }

    mobileActionSidebarBridge.postVisibility(
      shouldSyncMobileActionSidebarVisible,
    );
  }, [
    isMobileBrowser,
    shouldSyncMobileActionSidebarVisible,
    mobileActionSidebarBridge,
  ]);
};

export const usePanelVisibilityReport = ({
  onPanelVisibilityChange,
  isPanelSurfaceVisible,
  effectiveWidth,
}: {
  onPanelVisibilityChange:
    ((panel: { isVisible: boolean; widthPx: number }) => void) | undefined;
  isPanelSurfaceVisible: boolean;
  effectiveWidth: number;
}) => {
  // Effect: reports to the host's native panel (mobile sidebar view) whether a sidebar surface shows and its width.
  useEffect(() => {
    onPanelVisibilityChange?.({
      isVisible: isPanelSurfaceVisible,
      widthPx: effectiveWidth,
    });
  }, [onPanelVisibilityChange, isPanelSurfaceVisible, effectiveWidth]);
};

export const useMobileUiReadyReport = ({
  onMobileUiReady,
  shouldRenderMobileBrowserTopBar,
}: {
  onMobileUiReady: (() => void) | undefined;
  shouldRenderMobileBrowserTopBar: boolean;
}) => {
  // Effect: animation frame that reports the mobile browser UI as ready once the top bar is painted.
  useEffect(() => {
    if (!shouldRenderMobileBrowserTopBar) {
      return;
    }

    const animationFrameId = window.requestAnimationFrame(() => {
      onMobileUiReady?.();
    });

    return () => {
      window.cancelAnimationFrame(animationFrameId);
    };
  }, [onMobileUiReady, shouldRenderMobileBrowserTopBar]);
};

export const useMobileBrowserBodyLayout = ({
  shouldRenderMobileBrowserTopBar,
  shouldShowMobileActionBarRail,
  shouldUsePhoneShell,
  viewportWidth,
}: {
  shouldRenderMobileBrowserTopBar: boolean;
  shouldShowMobileActionBarRail: boolean;
  shouldUsePhoneShell: boolean;
  viewportWidth: number;
}) => {
  // Effect: host page body styles and window "resize" listeners that make room for the mobile browser top bar.
  useEffect(() => {
    // The phone header and footer float over the page, so it keeps its own layout.
    if (!shouldRenderMobileBrowserTopBar || shouldUsePhoneShell) {
      return;
    }

    const body = document.body;
    const previousPosition = snapshotInlineStyle(body, "position");
    const previousTop = snapshotInlineStyle(body, "top");
    const previousTransformOrigin = snapshotInlineStyle(
      body,
      "transform-origin",
    );
    const previousTransform = snapshotInlineStyle(body, "transform");

    const applyBodyLayout = () => {
      const currentViewportWidth =
        window.visualViewport?.width ?? viewportWidth;
      body.style.setProperty("position", "relative", "important");
      body.style.setProperty(
        "top",
        `${MOBILE_BROWSER_HEADER_HEIGHT_PX}px`,
        "important",
      );
      body.style.setProperty("transform-origin", "left top", "important");
      body.style.setProperty(
        "transform",
        `scale(${resolveMobileBrowserPageScale(
          currentViewportWidth,
          shouldShowMobileActionBarRail ? MOBILE_DASHBOARD_ACTION_BAR_WIDTH : 0,
        )})`,
        "important",
      );
    };

    applyBodyLayout();
    window.addEventListener("resize", applyBodyLayout);
    window.visualViewport?.addEventListener("resize", applyBodyLayout);

    return () => {
      window.removeEventListener("resize", applyBodyLayout);
      window.visualViewport?.removeEventListener("resize", applyBodyLayout);
      restoreInlineStyle(body, "position", previousPosition);
      restoreInlineStyle(body, "top", previousTop);
      restoreInlineStyle(body, "transform-origin", previousTransformOrigin);
      restoreInlineStyle(body, "transform", previousTransform);
    };
  }, [
    shouldRenderMobileBrowserTopBar,
    shouldShowMobileActionBarRail,
    shouldUsePhoneShell,
    viewportWidth,
  ]);
};

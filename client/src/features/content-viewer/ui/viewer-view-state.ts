import { getDashboardViewState } from "@/features/core/utils/dashboard-view-state";
import { MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH } from "@/features/in-page-ui/ui/phone-shell/types";
import type { BrowserDeviceInfo } from "@/features/ui-environment/types";

/** The failure message uses it too, so "Back" takes the same way as in the reader. */
export function getViewerViewState(deviceInfo: BrowserDeviceInfo | undefined) {
  const viewportWidth =
    deviceInfo?.viewportWidth ??
    (typeof window === "undefined" ? 1024 : window.innerWidth);
  const viewState = getDashboardViewState({
    deviceInfo,
    forceMobile:
      deviceInfo?.presentation === "touch" ||
      deviceInfo?.isMobilePreview === true,
    viewportHeight:
      deviceInfo?.viewportHeight ??
      (typeof window === "undefined" ? 768 : window.innerHeight),
    viewportWidth,
  });
  return {
    ...viewState,
    viewportWidth,
    isMobilePhone:
      viewState.viewType === "mobilePhone" ||
      viewportWidth <= MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH,
  };
}

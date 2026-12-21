export const ADD_CONTENT_MENU_OFFSET = 12;
const ADD_CONTENT_MENU_VIEWPORT_PADDING = 20;
const ADD_CONTENT_MENU_MIN_WIDTH = 278;
export const DASHBOARD_ACTION_BAR_WIDTH = 56;
export const MOBILE_SIDEBAR_ACTION_BAR_WIDTH = 45;
export type DashboardDisplayContext = "dashboard" | "sidebar";

// Reads layout, so it takes isOpen to be measured again when the menu
// opens or closes.
export function measureAddContentMenuPlacement(params: {
  displayContext: DashboardDisplayContext;
  targetElement: HTMLElement | null;
  isOpen: boolean;
}): "left-start" | "right-start" {
  const preferredPlacement =
    params.displayContext === "sidebar" ? "left-start" : "right-start";
  const targetElement = params.targetElement;
  if (!targetElement || typeof window === "undefined") {
    return preferredPlacement;
  }
  const targetRect = targetElement.getBoundingClientRect();
  const requiredSideSpace =
    ADD_CONTENT_MENU_MIN_WIDTH +
    ADD_CONTENT_MENU_OFFSET +
    ADD_CONTENT_MENU_VIEWPORT_PADDING;
  const hasLeftSpace = targetRect.left >= requiredSideSpace;
  const hasRightSpace =
    window.innerWidth - targetRect.right >= requiredSideSpace;
  if (preferredPlacement === "left-start" && !hasLeftSpace) {
    return hasRightSpace ? "right-start" : preferredPlacement;
  }
  if (preferredPlacement === "right-start" && !hasRightSpace) {
    return hasLeftSpace ? "left-start" : preferredPlacement;
  }
  return preferredPlacement;
}

export type SidebarDisplayMode = "overlay" | "sideBySide";

export const SIDEBAR_LAYOUTS = ["sideBySide", "overlay", "floating"] as const;
export type SidebarLayout = (typeof SIDEBAR_LAYOUTS)[number];

/** The sidebar mode the Sidebar renders with, from its layout and settings. */
export function resolveSidebarMode(params: {
  shouldUseSideBySideMobileBrowserLayout: boolean;
  useMobileActionBarLayout: boolean;
  optimisticSidebarMode: SidebarDisplayMode | null;
  defaultSidebarMode?: SidebarDisplayMode;
  configuredSidebarMode?: SidebarDisplayMode;
}): SidebarDisplayMode {
  const defaultSidebarMode = params.defaultSidebarMode ?? "overlay";
  if (params.shouldUseSideBySideMobileBrowserLayout) {
    return "sideBySide";
  }
  if (params.useMobileActionBarLayout) {
    return "overlay";
  }
  return (
    params.optimisticSidebarMode ??
    (defaultSidebarMode === "sideBySide"
      ? defaultSidebarMode
      : (params.configuredSidebarMode ?? defaultSidebarMode))
  );
}

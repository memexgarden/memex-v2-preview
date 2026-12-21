export type SidebarDisplayMode = 'overlay' | 'sideBySide'

/** The sidebar mode the Sidebar renders with, from its layout and settings. */
export function resolveSidebarMode(params: {
    shouldUseSideBySideMobileBrowserLayout: boolean
    useMobileActionBarLayout: boolean
    optimisticSidebarMode: SidebarDisplayMode | null
    defaultSidebarMode?: SidebarDisplayMode
    configuredSidebarMode?: SidebarDisplayMode
}): SidebarDisplayMode {
    const defaultSidebarMode = params.defaultSidebarMode ?? 'overlay'
    if (params.shouldUseSideBySideMobileBrowserLayout) {
        return 'sideBySide'
    }
    if (params.useMobileActionBarLayout) {
        return 'overlay'
    }
    return (
        params.optimisticSidebarMode ??
        (defaultSidebarMode === 'sideBySide'
            ? defaultSidebarMode
            : (params.configuredSidebarMode ?? defaultSidebarMode))
    )
}

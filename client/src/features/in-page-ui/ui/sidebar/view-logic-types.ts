import type { PhoneShellHostAdapter } from '@/features/in-page-ui/phone-shell/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { MobileActionSidebarBridgeServiceInterface } from '@/features/mobile-browser/types'
import type { SidebarLogic } from './sidebar-logic'
import type { SidebarDisplayMode } from './sidebar-mode'

export interface SidebarViewLogicState {
    isMoreMenuOpen: boolean
    isSidebarMenuOpen: boolean
    menuTriggerViewportY: number | null
    isToolsSheetOpen: boolean
    hasMountedSidebarMenuOverlay: boolean
    hasDismissedActivationIntro: boolean
    dismissedUpdateVersion: string | null
    optimisticSidebarMode: SidebarDisplayMode | null
    suppressSaveDeleteHover: boolean
    isAutoHighlightColorPickerOpen: boolean
    hasMountedDashboard: boolean
    currentPostHasVideo: boolean
    /** The open state the sidebar animates from; it catches up once the animation ends. */
    previousSidebarOpen: boolean | null
    ribbonAddTagsElement: HTMLButtonElement | null
    sidebarMenuButtonElement: HTMLButtonElement | null
}

export interface SidebarViewLogicInputs {
    defaultSidebarMode?: SidebarDisplayMode
    configuredSidebarMode?: SidebarDisplayMode
    showContentLoadingState?: boolean
    shouldShowActivationIntro: boolean
    useMobileActionBarLayout: boolean
    shouldUseSideBySideMobileBrowserLayout: boolean
    events: ExtUIContextType['events']
    /** The phone frame host's adapter while the frame is used; its `openNotes` replaces the Notes route. */
    phoneShellAdapter?: Pick<PhoneShellHostAdapter, 'openNotes' | 'openSummary'>
}

export interface SidebarViewLogicDependencies {
    sidebarLogic: SidebarLogic
    mobileActionSidebarBridge: MobileActionSidebarBridgeServiceInterface
}

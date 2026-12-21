export type SidebarRuntimeRenderMode =
    | 'extension'
    | 'mobile-browser'
    | 'demo'
    | 'viewer-frame'

export interface MobileBrowserNavigationControls {
    url?: string
    canGoBack: boolean
    canGoForward: boolean
    savedUrl?: string
    initialActionSidebarVisible?: boolean
    onBack(): void
    onForward(): void
}

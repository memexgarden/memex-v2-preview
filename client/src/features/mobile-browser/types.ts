import type { MobileBrowserOpenUrlMessage } from '@app/common/features/mobile-browser/types'
export * from '@app/common/features/mobile-browser/types'

export interface MobileAssetProxy {
    fetchMobileProxiedAssetDataUri(url: string): Promise<string | null>
    getMobileProxiedAssetDataUri(url: string): string | null
    getMobileProxiedAssetsVersion(): number
    shouldProxyMobileAssetUrl(url: string): boolean
    subscribeToMobileProxiedAssets(listener: () => void): () => void
}

export type { MobileBrowserActionSidebarVisibilityMessage } from '@app/common/features/mobile-browser/mobile-browser-messages'
import type { MobileBrowserActionSidebarVisibilityMessage } from '@app/common/features/mobile-browser/mobile-browser-messages'

export interface MobileActionSidebarBridgeServiceInterface {
    postVisibility(
        isVisible: boolean,
        reason?: MobileBrowserActionSidebarVisibilityMessage['reason'],
    ): void
}

export interface MobileBrowserServiceInterface {
    openUrl(params: Omit<MobileBrowserOpenUrlMessage, 'type'>): void
}

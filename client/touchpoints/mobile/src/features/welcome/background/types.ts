import type { AuthSessionPayload } from '@app/common/features/auth/services/types'

export interface WelcomeBackgroundRemoteInterface {
    saveSidebarPage(params: {
        url: string
        authSession: AuthSessionPayload
    }): Promise<void>
    getMobileActionSidebarVisibility(): Promise<boolean | null>
    setMobileActionSidebarVisibility(isVisible: boolean): Promise<void>
    buildWebViewPreloadStorageStatements(params: {
        sharedPayload?: unknown
        colorThemePreference: 'light' | 'dark' | 'system'
    }): string
    buildWebViewSharePayloadStorageScript(params: {
        sharedPayload: unknown
    }): string
}

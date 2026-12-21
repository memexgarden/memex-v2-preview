import type { ConnectInstanceApprovalBackgroundRemoteInterface } from '@/features/auth/background/connect-instance-approval-background'
import type { SupportedMobileOAuthProvider } from '@/features/auth/ui/mobile-oauth-bridge'
import type { AuthSuccessPayload } from '@/features/auth/ui/logic'
import type { UIThemePreference } from '@/utils/ui-theme-bootstrap'
import type { ThemePreferenceReader } from '@/features/ui-theme/types'
import type { ExtUIContextType, ExtUIEvent } from '@/ui-scripts/types'
import type { TaskState } from '@app/common/features/core/logic/logic'

export type PendingMobileOAuthRequest = {
    requestId: string
    providerId: SupportedMobileOAuthProvider
    resolve: (result: AuthSuccessPayload) => void
    reject: (error: Error) => void
}

export interface AuthPageLogicDependencies<
    T = ExtUIEvent,
> extends ExtUIContextType {
    closeDelayMs?: number
    onSuccess?: (params?: AuthSuccessPayload) => void
    skipTutorialRedirect?: boolean
    disableSuccessState?: boolean
    title?: string
    oauthRedirectTo?: string
    embedded?: boolean
    logoSrc?: string
    logoShape?: 'default' | 'avatar'
    /** Only the web app's connect page has one. */
    connectInstanceApproval?: ConnectInstanceApprovalBackgroundRemoteInterface
}

export interface AuthPageLogicState {
    themePreference: UIThemePreference
    supportChatState: TaskState
    supportChatError: string | null
}

export type AuthPageRuntimeDependencies = Pick<
    AuthPageLogicDependencies,
    'services' | 'bgModules' | 'storage'
> & {
    themePreference: ThemePreferenceReader
    initialInputs: Omit<
        AuthPageLogicDependencies,
        'services' | 'globalLogic' | 'bgModules' | 'storage' | 'globalState'
    >
}

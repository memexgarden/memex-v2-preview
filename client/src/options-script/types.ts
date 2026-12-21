import type { RemotelyCallableInterface } from '@/features/web-extension-rpc/stateful-logic/types'
import type { OptionsScriptEvent } from './events'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { OptionsScriptGlobalUILogic } from '@/features/global-ui-state/ui/options-script-logic'
import { OAuthProviderId } from '@app/common/features/auth/services/types'

export interface OptionsContextType extends ExtUIContextType<OptionsScriptGlobalUILogic> {}

export interface OptionsScriptRemoteInterface extends RemotelyCallableInterface<OptionsScriptEvent> {
    auth: {
        /** `newUserLandingUrl`: where a new account goes; null for an existing one. */
        handleOAuthSuccess(params: {
            newUserLandingUrl: string | null
        }): Promise<void>
        handleOAuthError(
            providerId: OAuthProviderId,
            error: { code?: string | null; message?: string | null },
        ): Promise<void>
    }
}

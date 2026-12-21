import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type { FeatureSettingsGlobalPlugin } from './ui/feature-settings-global-plugin'

export type FeatureSettingsReader = FeatureSettingsGlobalPlugin['reader']

export interface MobileInstanceBridgeServiceInterface {
    postMessage(message: string): void
}

export interface ExtensionPairingServiceInterface {
    createCode(input: {
        publicOrigin: string
        extensionId: string
        instanceId: string
        nonce: string
        session: Pick<
            AuthSessionPayload,
            'accessToken' | 'refreshToken' | 'expiresAt'
        >
    }): Promise<{ code: string; expiresAt: number }>
}

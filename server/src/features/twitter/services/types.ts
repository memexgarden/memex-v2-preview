import type {
    XCredentialSetupEnvelope,
    XCredentialSetupSaveInput,
} from '@app/common/features/twitter/credential-setup'

export type {
    TwitterServiceInterface,
    TwitterBroadcast,
    TwitterRemoteImageAsset,
    TwitterAuthenticatedUserProfile,
} from '../types'

export interface XCredentialSetupServiceInterface {
    prepare(userId: string): Promise<XCredentialSetupEnvelope>
    decrypt(userId: string, input: XCredentialSetupSaveInput): Promise<unknown>
}

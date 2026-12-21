import type { MemexSocialProviderCapabilities } from '@app/common/features/self-hosting/providers'
import {
    resolveSocialContentProviderConfig,
    type EnvironmentReader,
} from './services/provider-config'

export function getSocialContentProviderCapabilities(
    readEnvironment?: EnvironmentReader,
): MemexSocialProviderCapabilities {
    const config = resolveSocialContentProviderConfig(readEnvironment)
    const configured = config.mode !== 'disabled'

    return {
        mode: config.mode,
        operations: configured ? config.operations : [],
        configured,
    }
}

import type { MemexSocialOperation } from '@app/common/features/self-hosting/providers'

export type SocialContentProviderAcquireOptions = {
    upstreamBearerToken?: string
}

export type AcquireSocialContent = (
    operation: MemexSocialOperation,
    input: Record<string, string>,
    options?: SocialContentProviderAcquireOptions,
) => Promise<unknown>

export interface SocialContentProviderServiceInterface {
    acquire: AcquireSocialContent
}

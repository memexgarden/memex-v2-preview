import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import { getMemexWebRuntimeConfig } from '@/setup/api-url'

/** The origin of the self-hosted server that serves this page; null on memex.garden and in clients without a runtime config. */
export function getSelfHostedPublicOrigin(): string | null {
    const runtime = getMemexWebRuntimeConfig()
    return runtime && runtime.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN
        ? runtime.publicOrigin
        : null
}

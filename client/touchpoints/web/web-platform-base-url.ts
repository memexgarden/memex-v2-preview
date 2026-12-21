import {
    isLocalMemexHostname,
    isTunnelMemexHostname,
} from '@/utils/memex-url-utils'
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from '@app/common/features/self-hosting/runtime-config-global'
import type { GlobalWithMemexWebRuntimeConfig } from '@app/common/features/self-hosting/runtime-config'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'

const LOCAL_WEB_PLATFORM_PORT = '54323'
const LOCAL_WEB_PLATFORM_URL = `http://localhost:${LOCAL_WEB_PLATFORM_PORT}`
const PRODUCTION_WEB_PLATFORM_URL = HOSTED_MEMEX_PUBLIC_ORIGIN

interface LocationLike {
    protocol: string
    hostname: string
    port?: string
}

export function getWebPlatformBaseUrl(
    locationLike?: LocationLike | null,
): string {
    const runtimeOrigin = (globalThis as GlobalWithMemexWebRuntimeConfig)[
        MEMEX_RUNTIME_CONFIG_GLOBAL
    ]?.publicOrigin
    if (runtimeOrigin) {
        return runtimeOrigin.replace(/\/+$/, '')
    }

    if (
        locationLike == null ||
        (locationLike.protocol !== 'http:' &&
            locationLike.protocol !== 'https:')
    ) {
        return LOCAL_WEB_PLATFORM_URL
    }

    if (!isLocalMemexHostname(locationLike.hostname)) {
        if (isTunnelMemexHostname(locationLike.hostname)) {
            return `${locationLike.protocol}//${locationLike.hostname}`
        }
        return PRODUCTION_WEB_PLATFORM_URL
    }

    const localUrl = new URL(LOCAL_WEB_PLATFORM_URL)
    localUrl.hostname = locationLike.hostname
    if (locationLike.port) {
        localUrl.port = locationLike.port
    }
    return localUrl.toString().replace(/\/$/, '')
}

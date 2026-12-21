import { isEmulator, type RuntimeEnvSnapshot } from '@app/common/utils/env'
import { resolveMemexPublicEndpoints } from '@app/common/features/self-hosting/endpoints'

const LOCAL_HOSTNAMES = new Set([
    'localhost',
    '127.0.0.1',
    '0.0.0.0',
    '[::1]',
    '10.0.2.2',
])

export interface ImageUrlRuntimeConfig {
    readonly isEmulator: boolean
    readonly publicOrigin: string
    readonly apiBaseUrl: string
    readonly storageBaseUrl: string
    readonly publicImageFunctionBaseUrl: string
    readonly mediaBaseUrl: string
}

export interface RuntimeConfig extends ImageUrlRuntimeConfig {
    readonly isProduction: boolean
}

export interface RuntimeConfigDependencies {
    environment: RuntimeEnvSnapshot
    localPublicImageFunctionBaseUrl?: string
}

const readString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined

const isEnabled = (value: unknown): boolean =>
    value === true || value === 'true'

const isLocalUrl = (url: string | undefined): boolean => {
    if (!url) {
        return false
    }

    try {
        return LOCAL_HOSTNAMES.has(new URL(url).hostname)
    } catch {
        return false
    }
}

export const createRuntimeConfig = (
    deps: RuntimeConfigDependencies,
): RuntimeConfig => {
    const localPublicImageFunctionBaseUrl = readString(
        deps.localPublicImageFunctionBaseUrl,
    )
    const publicOrigin =
        readString(deps.environment.publicOrigin) ??
        readString(deps.environment.apiUrl) ??
        readString(deps.environment.functionsUrl) ??
        localPublicImageFunctionBaseUrl
    if (!publicOrigin) throw new Error('Memex public origin is required')
    const endpoints = resolveMemexPublicEndpoints(publicOrigin)
    const mode =
        readString(deps.environment.mode) ??
        readString(deps.environment.nodeEnv) ??
        ''
    const shouldPreferLocalPublicImageFunctionBaseUrl =
        isEnabled(deps.environment.useEmulator) ||
        mode === 'development' ||
        mode === 'test'
    const emulator = isEmulator(deps.environment)
    const publicImageFunctionBaseUrl =
        localPublicImageFunctionBaseUrl &&
        shouldPreferLocalPublicImageFunctionBaseUrl &&
        !isLocalUrl(endpoints.publicOrigin)
            ? resolveMemexPublicEndpoints(localPublicImageFunctionBaseUrl)
                  .functionsUrl
            : endpoints.functionsUrl

    return Object.freeze({
        isEmulator: emulator,
        isProduction: !emulator,
        publicOrigin: endpoints.publicOrigin,
        apiBaseUrl: endpoints.apiUrl,
        storageBaseUrl: endpoints.storageUrl,
        publicImageFunctionBaseUrl,
        mediaBaseUrl: endpoints.mediaUrl,
    })
}

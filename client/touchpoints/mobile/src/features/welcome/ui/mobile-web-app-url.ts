import {
    DEFAULT_LOCAL_MEMEX_WEB_APP_PORT,
    HOSTED_MEMEX_PUBLIC_ORIGIN,
} from '@app/common/features/self-hosting/endpoints'

function normalizeLocalHostForPlatform(params: {
    host?: string
    platform: 'ios' | 'android'
}): string {
    const normalizedHost = params.host?.trim()

    if (params.platform !== 'android') {
        return normalizedHost || '127.0.0.1'
    }

    if (
        !normalizedHost ||
        normalizedHost === '127.0.0.1' ||
        normalizedHost === 'localhost' ||
        normalizedHost === '0.0.0.0' ||
        normalizedHost === '::1'
    ) {
        return '10.0.2.2'
    }

    return normalizedHost
}

function isLocalHost(host?: string): boolean {
    const normalizedHost = host?.trim()
    return (
        !normalizedHost ||
        normalizedHost === '127.0.0.1' ||
        normalizedHost === 'localhost' ||
        normalizedHost === '0.0.0.0' ||
        normalizedHost === '::1'
    )
}

export type MobileWebAppPathname =
    | '/dashboard'
    | '/onboarding'
    | '/auth'
    | '/mobile-content-script-bridge'
    | '/sidebar-runtime/manifest.json'
    | '/mobile-saved-page/'
    | '/mobile-sidebar/'

export function normalizeLocalDashboardHost(params: {
    host?: string
    platform: 'ios' | 'android'
}): string {
    return normalizeLocalHostForPlatform(params)
}

export function buildMobileWebAppRuntimeUrl(params: {
    pathname: MobileWebAppPathname
    platform: 'ios' | 'android'
    overrideUrl?: string
    useProductionBackend?: boolean
    isDev?: boolean
    hostCandidates?: (string | undefined)[]
    localWebPort?: string
}): string {
    const { pathname } = params
    const overrideUrl = params.overrideUrl?.trim()
    const withMobilePreview = (value: string): string => {
        const url = new URL(value)
        url.searchParams.set('mobilePreview', '1')
        return url.toString()
    }

    if (overrideUrl) {
        try {
            const parsed = new URL(
                overrideUrl.includes('://')
                    ? overrideUrl
                    : `https://${overrideUrl}`,
            )
            const normalizedBasePath =
                !parsed.pathname || parsed.pathname === '/'
                    ? ''
                    : parsed.pathname.replace(
                          /\/(dashboard|onboarding|auth|mobile-content-script-bridge|mobile-saved-page|mobile-sidebar|sidebar-runtime\.js|sidebar-runtime\/manifest\.json)\/?$/,
                          '',
                      )
            parsed.pathname = `${normalizedBasePath.replace(/\/$/, '')}${pathname}`
            parsed.searchParams.set('mobilePreview', '1')
            return parsed.toString()
        } catch {
            const normalizedBase = overrideUrl
                .replace(/\/(dashboard|onboarding)(\?.*)?$/, '')
                .replace(
                    /\/(auth|mobile-content-script-bridge|mobile-saved-page\/?|mobile-sidebar\/?|sidebar-runtime\.js|sidebar-runtime\/manifest\.json)(\?.*)?$/,
                    '',
                )
                .replace(/\/?$/, '')

            return withMobilePreview(`${normalizedBase}${pathname}`)
        }
    }

    if (params.useProductionBackend) {
        return withMobilePreview(`${HOSTED_MEMEX_PUBLIC_ORIGIN}${pathname}`)
    }

    const extractHost = (value?: string): string | undefined => {
        if (!value) {
            return undefined
        }
        try {
            const parsed = new URL(
                value.includes('://') ? value : `http://${value}`,
            )
            return parsed.hostname || undefined
        } catch {
            return value.split(':')[0]?.trim() || undefined
        }
    }

    const host = (params.hostCandidates ?? [])
        .map((candidate) => extractHost(candidate))
        .find((candidate) => Boolean(candidate))

    const resolvedHost = normalizeLocalDashboardHost({
        host,
        platform: params.platform,
    })
    const localWebPort =
        params.localWebPort?.trim() || DEFAULT_LOCAL_MEMEX_WEB_APP_PORT

    return withMobilePreview(
        `http://${resolvedHost}:${localWebPort}${pathname}`,
    )
}

export function normalizeLocalUrlForPlatform(params: {
    url: string
    platform: 'ios' | 'android'
    host?: string
}): string {
    const trimmedUrl = params.url.trim()
    if (!trimmedUrl) {
        return trimmedUrl
    }

    try {
        const parsed = new URL(trimmedUrl)
        const runtimeHost = params.host?.trim()
        if (isLocalHost(parsed.hostname)) {
            if (isLocalHost(runtimeHost)) {
                parsed.hostname = normalizeLocalHostForPlatform({
                    host: parsed.hostname,
                    platform: params.platform,
                })
            } else if (runtimeHost) {
                parsed.hostname = runtimeHost
            }
        }
        return parsed.toString()
    } catch {
        return trimmedUrl
    }
}

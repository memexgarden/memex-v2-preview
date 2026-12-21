import allowedRemoteImageHostPatternsJson from './allowed-remote-image-host-patterns.json'
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from '@app/common/features/self-hosting/runtime-config-global'
import type { GlobalWithMemexWebRuntimeConfig } from '@app/common/features/self-hosting/runtime-config'
import {
    HOSTED_MEMEX_PUBLIC_ORIGIN,
    resolveMemexPublicEndpoints,
} from '@app/common/features/self-hosting/endpoints'

type HostPattern = {
    protocol: 'http:' | 'https:'
    host: string
}

function getRuntimeControlledOrigins(): Set<string> {
    const config = (globalThis as GlobalWithMemexWebRuntimeConfig)[
        MEMEX_RUNTIME_CONFIG_GLOBAL
    ]
    const origins = new Set<string>([
        resolveMemexPublicEndpoints(HOSTED_MEMEX_PUBLIC_ORIGIN).publicOrigin,
    ])
    for (const value of [
        config?.publicOrigin,
        config?.imagesUrl,
        config?.mediaUrl,
        config?.functionsUrl,
    ]) {
        if (!value) continue
        try {
            origins.add(new URL(value).origin)
        } catch {
            // Runtime config is validated at its source.
        }
    }
    return origins
}

const FAVICON_PATH_CANDIDATES = new Set([
    '/favicon.ico',
    '/favicon.png',
    '/favicon.svg',
    '/apple-touch-icon.png',
    '/apple-touch-icon.svg',
    '/icon.png',
    '/icon.svg',
])

export const ALLOWED_REMOTE_IMAGE_HOST_PATTERNS =
    allowedRemoteImageHostPatternsJson as string[]

function isLocalPublicImageUrl(url: URL): boolean {
    return (
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        isPrivateOrLocalHostname(url.hostname) &&
        url.pathname.startsWith('/api/v1/functions/public-image/')
    )
}

function isDirectStorageObjectUrl(url: URL): boolean {
    return (
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        (url.pathname.startsWith('/api/v1/storage/object/public/') ||
            url.pathname.startsWith('/api/v1/storage/object/images/'))
    )
}

function isExtensionAssetUrl(url: URL): boolean {
    return url.protocol === 'chrome-extension:'
}

function isSameOriginUiAssetUrl(url: URL): boolean {
    try {
        return (
            (url.protocol === 'https:' || url.protocol === 'http:') &&
            globalThis.location?.origin === url.origin
        )
    } catch {
        return false
    }
}

function parseIpv4Address(hostname: string): number[] | null {
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
        return null
    }

    const parts = hostname.split('.').map((part) => Number(part))
    if (
        parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
    ) {
        return null
    }

    return parts
}

function isPrivateOrLocalHostname(hostname: string): boolean {
    const normalizedHostname = hostname.trim().toLowerCase()
    if (
        normalizedHostname === 'localhost' ||
        normalizedHostname === '0.0.0.0' ||
        normalizedHostname === '127.0.0.1' ||
        normalizedHostname === '::1' ||
        normalizedHostname.endsWith('.local')
    ) {
        return true
    }

    const ipv4 = parseIpv4Address(normalizedHostname)
    if (!ipv4) {
        return (
            normalizedHostname.startsWith('fe80:') ||
            normalizedHostname.startsWith('fc') ||
            normalizedHostname.startsWith('fd')
        )
    }

    const [first, second] = ipv4
    return (
        first === 10 ||
        first === 127 ||
        (first === 169 && second === 254) ||
        (first === 172 && second >= 16 && second <= 31) ||
        (first === 192 && second === 168)
    )
}

function parseHostPattern(pattern: string): HostPattern | null {
    try {
        const parsed = new URL(pattern)
        return {
            protocol: parsed.protocol as HostPattern['protocol'],
            host: parsed.hostname.toLowerCase(),
        }
    } catch {
        return null
    }
}

function matchesHostPattern(hostname: string, patternHost: string): boolean {
    if (!patternHost.startsWith('*.')) {
        return hostname === patternHost
    }

    const suffix = patternHost.slice(2)
    return hostname === suffix || hostname.endsWith(`.${suffix}`)
}

export function getAllowedRemoteImageCspOrigins(): string[] {
    return ALLOWED_REMOTE_IMAGE_HOST_PATTERNS.map((pattern) =>
        pattern.replace(/\/\*$/, ''),
    )
}

export function isAllowlistedRemoteImageUrl(url: string): boolean {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return false
    }

    if (
        (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
        isPrivateOrLocalHostname(parsed.hostname)
    ) {
        return false
    }

    const normalizedHostname = parsed.hostname.toLowerCase()
    return ALLOWED_REMOTE_IMAGE_HOST_PATTERNS.some((pattern) => {
        const parsedPattern = parseHostPattern(pattern)
        return (
            parsedPattern != null &&
            parsed.protocol === parsedPattern.protocol &&
            matchesHostPattern(normalizedHostname, parsedPattern.host)
        )
    })
}

export function isDirectUiSafeImageUrl(url: string): boolean {
    return url.startsWith('data:') || url.startsWith('blob:')
}

export function isControlledAssetImageUrl(url: string): boolean {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return false
    }

    if (isLocalPublicImageUrl(parsed) || isDirectStorageObjectUrl(parsed)) {
        return true
    }

    if (getRuntimeControlledOrigins().has(parsed.origin)) {
        return true
    }

    return false
}

export function isBackgroundFetchableImageUrl(url: string): boolean {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return false
    }

    if (
        isExtensionAssetUrl(parsed) ||
        isSameOriginUiAssetUrl(parsed) ||
        isControlledAssetImageUrl(url)
    ) {
        return true
    }

    return (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        !isPrivateOrLocalHostname(parsed.hostname)
    )
}

export function isPublicWebsiteFaviconCandidateUrl(url: string): boolean {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return false
    }

    return (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        !isPrivateOrLocalHostname(parsed.hostname) &&
        FAVICON_PATH_CANDIDATES.has(parsed.pathname.toLowerCase())
    )
}

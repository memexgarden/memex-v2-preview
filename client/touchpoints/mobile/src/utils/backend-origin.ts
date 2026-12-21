import { MEMEX_PUBLIC_ENDPOINT_PATHS } from '@app/common/features/self-hosting/endpoints'

export function canonicalMobileBackendOrigin(url: string): string {
    return url.replace(/\/+$/, '')
}

function isLoopbackHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase()
    return (
        normalized === 'localhost' ||
        normalized === '127.0.0.1' ||
        normalized === '0.0.0.0' ||
        normalized === '::1' ||
        normalized === '[::1]'
    )
}

function isPrivateIpv4Host(hostname: string): boolean {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname)
    if (!match) return false
    const octets = match.slice(1).map(Number)
    if (octets.some((octet) => octet > 255)) return false
    const [a, b] = octets
    return (
        a === 10 ||
        a === 127 ||
        (a === 192 && b === 168) ||
        (a === 172 && b >= 16 && b <= 31)
    )
}

function isLocalNetworkHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase()
    return (
        isLoopbackHost(normalized) ||
        isPrivateIpv4Host(normalized) ||
        normalized.endsWith('.local')
    )
}

export function nativeAuthIssuerMatchesBackend(
    issuer: string | null,
    backendUrl: string,
): boolean {
    if (!issuer || !backendUrl) return false
    try {
        const issuerUrl = new URL(issuer)
        const backendOrigin = new URL(canonicalMobileBackendOrigin(backendUrl))
        if (
            issuerUrl.search !== '' ||
            issuerUrl.hash !== '' ||
            issuerUrl.pathname.replace(/\/$/, '') !==
                MEMEX_PUBLIC_ENDPOINT_PATHS.authApi
        ) {
            return false
        }
        if (issuerUrl.origin === backendOrigin.origin) {
            return true
        }
        // Local HTTP backends configure a loopback MEMEX_PUBLIC_ORIGIN (such as
        // http://localhost:<port>), while Android emulators reach them via
        // 10.0.2.2 and physical devices via a LAN host on the same port.
        return (
            issuerUrl.protocol === 'http:' &&
            backendOrigin.protocol === 'http:' &&
            issuerUrl.port === backendOrigin.port &&
            isLoopbackHost(issuerUrl.hostname) &&
            isLocalNetworkHost(backendOrigin.hostname)
        )
    } catch {
        return false
    }
}

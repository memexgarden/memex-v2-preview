import {
    APP_ENTRY_EXACT_PATHS,
    APP_ENTRY_ROUTE_PREFIX_PATHS,
} from '../../../src/features/app-entry-points/paths'

export type WebsiteClientRouteEntry = 'app' | 'comparison' | 'marketing'

export const WEBSITE_ROUTE_REDIRECTS = [
    { from: '/bookmarklet', to: '/' },
    { from: '/theme', to: '/components' },
]
function normalizePathname(pathname: string): string {
    const normalizedPathname = pathname.trim() || '/'

    if (normalizedPathname === '/') {
        return normalizedPathname
    }

    return normalizedPathname.replace(/\/+$/, '')
}

function isRootExternalUrlPath(pathname: string): boolean {
    return pathname.startsWith('/http://') || pathname.startsWith('/https://')
}

export function getWebsiteClientRouteEntry(
    pathname: string,
): WebsiteClientRouteEntry {
    const normalizedPathname = normalizePathname(pathname)

    if (
        APP_ENTRY_EXACT_PATHS.has(normalizedPathname) ||
        isRootExternalUrlPath(normalizedPathname) ||
        APP_ENTRY_ROUTE_PREFIX_PATHS.some(
            (prefixPath) =>
                normalizedPathname === prefixPath ||
                normalizedPathname.startsWith(`${prefixPath}/`),
        )
    ) {
        return 'app'
    }

    if (normalizedPathname.startsWith('/compare/')) {
        return 'comparison'
    }

    return 'marketing'
}

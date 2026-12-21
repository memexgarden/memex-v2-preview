import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import { getContentEntityUrl } from '@/utils/page-interactions'
import { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from '@/features/auth/ui/mobile-oauth-bridge'
import { buildSharedReadPath } from '@app/common/features/sharing/shared-link-url'
import { isNativeTouchPresentation } from '@/features/core/ui/host-environment'
import { getMemexUrl } from '@/utils/memex-url-utils'

const SPECIAL_VIEWER_CONTENT_TYPES = new Set<ContentEntity['type']>([
    'web',
    'substack',
    'pdf',
    'youtube',
    'youtubeShorts',
])
export const MOBILE_DASHBOARD_VIEWER_QUERY_PARAM = 'mobileViewer'
export const MOBILE_DASHBOARD_NAVIGATION_EVENT_NAME =
    'memex-mobile-dashboard-navigation'
const PRESERVED_MOBILE_QUERY_PARAMS = [
    'mobilePreview',
    'mobilePlatform',
    MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM,
]

export function getPreservedMobileViewerSearch(search: string): string {
    const currentParams = new URLSearchParams(search)
    const preservedParams = new URLSearchParams()

    for (const key of PRESERVED_MOBILE_QUERY_PARAMS) {
        const value = currentParams.get(key)
        if (value != null) {
            preservedParams.set(key, value)
        }
    }

    const queryString = preservedParams.toString()
    return queryString.length > 0 ? `?${queryString}` : ''
}

export function canOpenContentInViewer(
    entity: Pick<ContentEntity, 'type'>,
    runtimeConfig: ImageUrlRuntimeConfig,
): boolean {
    if (SPECIAL_VIEWER_CONTENT_TYPES.has(entity.type)) {
        return true
    }

    if (!('id' in entity) || typeof entity.id !== 'string') {
        return false
    }

    return getContentEntityUrl(entity as ContentEntity, runtimeConfig) != null
}

export function getViewerUrlForContentEntity(
    entity: Pick<ContentEntity, 'id' | 'type'>,
    runtimeConfig: ImageUrlRuntimeConfig,
    options: { search?: string; selectorId?: string } = {},
): string | null {
    if (!canOpenContentInViewer(entity, runtimeConfig)) {
        return null
    }

    const search =
        options.search ??
        (typeof window === 'undefined' ? '' : window.location.search)
    const preservedSearch = getPreservedMobileViewerSearch(search)
    const viewerParams = new URLSearchParams(preservedSearch)
    viewerParams.set('contentId', entity.id)
    if (options.selectorId) {
        viewerParams.set('selectorId', options.selectorId)
    }

    if (
        typeof window !== 'undefined' &&
        isNativeTouchPresentation(window) &&
        entity.type !== 'pdf'
    ) {
        viewerParams.set(MOBILE_DASHBOARD_VIEWER_QUERY_PARAM, '1')
        return getMemexUrl(
            `/dashboard?${viewerParams.toString().replace(/\+/g, '%20')}`,
        )
    }

    viewerParams.delete('contentId')
    const readPath = buildSharedReadPath({ contentId: entity.id })
    const queryString = viewerParams.toString().replace(/\+/g, '%20')
    return getMemexUrl(
        `${readPath}${queryString ? `${readPath.includes('?') ? '&' : '?'}${queryString}` : ''}`,
    )
}

export function isMobileDashboardViewerUrl(url: string): boolean {
    try {
        const parsed = new URL(
            url,
            typeof window === 'undefined'
                ? 'https://memex.garden'
                : window.location.origin,
        )
        return (
            parsed.pathname.replace(/\/$/, '') === '/dashboard' &&
            parsed.searchParams.get(MOBILE_DASHBOARD_VIEWER_QUERY_PARAM) === '1'
        )
    } catch {
        return false
    }
}

export function isViewerRouteUrl(url: string): boolean {
    try {
        const parsed = new URL(
            url,
            typeof window === 'undefined'
                ? 'https://memex.garden'
                : window.location.origin,
        )
        const pathname = parsed.pathname.replace(/\/$/, '')
        return pathname === '/read' || pathname.startsWith('/read/')
    } catch {
        return false
    }
}

export function dispatchMobileDashboardNavigation(url: string): void {
    window.dispatchEvent(
        new CustomEvent(MOBILE_DASHBOARD_NAVIGATION_EVENT_NAME, {
            detail: { url },
        }),
    )
}

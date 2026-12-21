import { MOBILE_DASHBOARD_VIEWER_QUERY_PARAM } from '@/utils/open-in-viewer'
import { getCardPreview } from './website/features/landing-page/card-preview'
import { getNativeHostEnvironment } from '@/features/ui-environment/host-environment'
import {
    getBootstrappedDocumentThemeSync,
    getStoredUIThemeSync,
    resolveUIThemePreference,
    type UITheme,
} from '@/utils/ui-theme-bootstrap'
import type { DashboardRoute } from '@/features/dashboard/event-router'

const DEFAULT_WEBSITE_THEME: UITheme = 'dark'

export function getInitialDashboardRouteFromPathname(
    pathname: string,
): DashboardRoute | undefined {
    const normalizedPathname = pathname.replace(/\/+$/, '')
    if (
        normalizedPathname === '/search' ||
        normalizedPathname === '/dashboard/search'
    ) {
        return 'search'
    }
    if (
        normalizedPathname === '/ask' ||
        normalizedPathname === '/dashboard/ask'
    ) {
        return 'agent-chat'
    }
    return undefined
}

export function getInitialWebsiteTheme(): UITheme {
    if (typeof window !== 'undefined') {
        const embeddedTheme = new URLSearchParams(window.location.search).get(
            'uiTheme',
        )
        if (embeddedTheme === 'light' || embeddedTheme === 'dark') {
            return embeddedTheme
        }
    }
    const fallbackTheme =
        typeof window !== 'undefined' &&
        getNativeHostEnvironment(window)?.presentation === 'touch'
            ? 'light'
            : DEFAULT_WEBSITE_THEME
    return (
        getBootstrappedDocumentThemeSync() ??
        resolveUIThemePreference(getStoredUIThemeSync(), {
            disableSystemThemeDetection: true,
            fallbackTheme,
        })
    )
}

export function getDashboardQuery(search: string) {
    const params = new URLSearchParams(search)
    return {
        sharedToken: params.get('shared')?.trim() || undefined,
        sharedInviteId: params.get('sharedInvite')?.trim() || undefined,
        sharedResourceId: params.get('sharedResourceId')?.trim() || undefined,
        selectedDashboardViewId: params.get('viewId')?.trim() || undefined,
        shouldShowMobileViewerOverlay:
            params.get(MOBILE_DASHBOARD_VIEWER_QUERY_PARAM) === '1',
        opensAdminSettings: params.get('settings') === 'admin',
        cardPreview: getCardPreview(search),
    }
}

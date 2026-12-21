import { isForcedMobileDashboard } from '@/features/dashboard/utils/is-forced-mobile-dashboard'
import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'

interface Params {
    search: string
    pathname?: string
    hasUser: boolean
}

export interface DashboardAuthSyncConfig {
    mode: string | null
    requestId: string | null
    isForceMobile: boolean
    shouldSyncInstalledExtension: boolean
    shouldHandleAuthRelay: boolean
}

export function getDashboardAuthSyncConfig({
    search,
    pathname,
    hasUser,
}: Params): DashboardAuthSyncConfig {
    const urlParams = new URLSearchParams(search)
    const mode = urlParams.get('mode')
    const requestId = urlParams.get('requestId')
    const isForceMobile = isForcedMobileDashboard(search, pathname)
    const hasInstalledExtension = hasMemexExtensionInjection()

    return {
        mode,
        requestId,
        isForceMobile,
        shouldSyncInstalledExtension:
            hasUser && !isForceMobile && hasInstalledExtension,
        shouldHandleAuthRelay: hasUser && mode === 'auth' && requestId != null,
    }
}

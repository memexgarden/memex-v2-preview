import {
    DEMO_MODE_QUERY_PARAM,
    normalizeDemoSlug,
} from '@app/common/features/demo-mode/types'
import { HERO_PREVIEW_SLUG } from '@/features/demo-mode/config'

// The web app's storage area (`WebChromeLocalStorageAdapter`) keeps
// each value as JSON in the page's localStorage under this prefix.
import { WEB_STORAGE_AREA_KEY_PREFIX } from '@/features/local-storage/storage/chrome-local'

/**
 * Reads the dashboard's persisted values synchronously from the page's
 * localStorage, where the web app's storage area keeps them, so the first
 * render of the dashboard can use them.
 */
export class DashboardPageLocalStorage {
    constructor(private readonly localStorage: Pick<Storage, 'getItem'>) {}

    /** Null for a missing or unreadable value, as the asynchronous read gives. */
    getItem(key: string): unknown {
        try {
            const value = this.localStorage.getItem(
                `${WEB_STORAGE_AREA_KEY_PREFIX}${key}`,
            )
            return value ? JSON.parse(value) : null
        } catch {
            return null
        }
    }
}

/**
 * Null outside a web page: an extension page keeps these values in
 * chrome.storage, which has no synchronous read.
 */
export function getDashboardPageLocalStorage(): DashboardPageLocalStorage | null {
    if (
        typeof window === 'undefined' ||
        normalizeDemoSlug(
            new URLSearchParams(window.location.search).get(
                DEMO_MODE_QUERY_PARAM,
            ),
        ) === HERO_PREVIEW_SLUG ||
        (window.location.protocol !== 'http:' &&
            window.location.protocol !== 'https:')
    ) {
        return null
    }
    try {
        return new DashboardPageLocalStorage(window.localStorage)
    } catch {
        return null
    }
}

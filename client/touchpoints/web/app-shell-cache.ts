import { resetAppShellCache } from '@/features/dashboard/services/app-update-service'
import { isMobileDashboardWebView } from './mobile-dashboard-offline-cache'

const APP_SHELL_SERVICE_WORKER_URL = '/app-shell-service-worker.js'
const WARM_MOBILE_SAVED_PAGE_MESSAGE = 'MEMEX_WARM_MOBILE_SAVED_PAGE'
const CHUNK_RECOVERY_STORAGE_KEY = 'memex:app-shell-chunk-recovery-at'
const CHUNK_RECOVERY_MIN_INTERVAL_MS = 60_000

function warmMobileSavedPage(registration: ServiceWorkerRegistration): void {
    const warm = () => {
        registration.active?.postMessage({
            type: WARM_MOBILE_SAVED_PAGE_MESSAGE,
        })
    }

    warm()
    void navigator.serviceWorker.ready.then(() => {
        warm()
    })
}

/**
 * Registers the app-shell service worker (see app-shell-service-worker.js) on
 * both desktop browsers and the React Native mobile WebView. The Vite dev
 * server serves no worker.
 */
export function registerAppShellServiceWorker(): void {
    if (
        import.meta.hot ||
        typeof navigator === 'undefined' ||
        !('serviceWorker' in navigator)
    ) {
        return
    }

    window.addEventListener('vite:preloadError', recoverFromMissingChunk)
    void navigator.serviceWorker
        .register(APP_SHELL_SERVICE_WORKER_URL, {
            scope: '/',
            updateViaCache: 'none',
        })
        .then((registration) => {
            if (isMobileDashboardWebView()) {
                warmMobileSavedPage(registration)
            }
        })
        .catch((error: unknown) => {
            // The app runs from the network without the worker.
            console.error('App shell service worker registration failed', error)
        })
}

/**
 * A lazy chunk of the running version is gone (a deploy replaced it and the
 * cache does not hold it): drop the cached shell and reload once, so the
 * page starts the deployed version.
 */
function recoverFromMissingChunk(event: Event): void {
    const lastRecoveryAt = Number(
        window.sessionStorage.getItem(CHUNK_RECOVERY_STORAGE_KEY) ?? 0,
    )
    if (Date.now() - lastRecoveryAt < CHUNK_RECOVERY_MIN_INTERVAL_MS) {
        // A reload did not help: let the error reach the app's error handling.
        return
    }
    event.preventDefault()
    window.sessionStorage.setItem(
        CHUNK_RECOVERY_STORAGE_KEY,
        String(Date.now()),
    )
    void resetAppShellCache().finally(() => window.location.reload())
}

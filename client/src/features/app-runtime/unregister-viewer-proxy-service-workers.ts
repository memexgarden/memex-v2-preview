import { isViewerProxyUrl } from '@/utils/memex-url-utils'
import type { ServiceWorkerServiceInterface } from './services/browser-service-worker-service'

// Proxied pages once ran on the app origin and could register their own workers.
// The proxy no longer allows that, so this only removes what is already installed.
export function unregisterViewerProxyServiceWorkers(
    serviceWorkers: ServiceWorkerServiceInterface,
): void {
    void serviceWorkers
        .unregisterMatchingWorkers(isViewerProxyUrl)
        .catch((error: unknown) => {
            console.error('Failed to remove viewer proxy workers:', error)
        })
}

self.importScripts('/mobile-dashboard-offline-runtime.js')

const background = new self.MobileOfflineBackground({
    storage: new self.MobileOfflineCacheStorage(
        caches,
        'memex-mobile-dashboard-runtime-v1',
    ),
    service: new self.MobileOfflineAssetService(fetch.bind(self)),
    origin: self.location.origin,
})

self.addEventListener('install', (event) => {
    event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim())
})

self.addEventListener('message', (event) => {
    if (event.data?.type !== 'MEMEX_WARM_MOBILE_DASHBOARD_OFFLINE_CACHE') {
        return
    }

    event.waitUntil(
        Promise.all([
            background.warmDashboardRuntime(),
            background.warmSavedPage(),
        ]),
    )
})

self.addEventListener('fetch', (event) => {
    const request = event.request
    if (
        request.method !== 'GET' ||
        !background.isSameOriginUrl(new URL(request.url))
    ) {
        return
    }

    if (background.isSavedPageNavigation(request)) {
        event.respondWith(
            (async () => {
                const result =
                    await background.fetchSavedPageNavigation(request)
                if (result.backgroundTask) {
                    event.waitUntil(result.backgroundTask)
                }
                return result.response
            })(),
        )
        return
    }

    if (background.isDashboardNavigation(request)) {
        event.respondWith(
            (async () => {
                const result =
                    await background.fetchDashboardNavigation(request)
                if (result.backgroundTask) {
                    event.waitUntil(result.backgroundTask)
                }
                return result.response
            })(),
        )
        return
    }

    if (!background.isDashboardRuntimeAsset(request)) {
        return
    }

    event.respondWith(
        (async () => {
            const result = await background.fetchDashboardRuntimeAsset(request)
            if (result.backgroundTask) {
                event.waitUntil(result.backgroundTask)
            }
            return result.response
        })(),
    )
})

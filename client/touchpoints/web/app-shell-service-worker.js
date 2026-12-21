/*
 * App-shell service worker for the web dashboard on desktop browsers and the
 * mobile app WebView.
 *
 * - Dashboard navigations get the cached shell at once. After each load the
 *   worker reads /app-shell/manifest.json; for a new deploy it caches every
 *   critical asset before it switches the cached shell. If an asset fetch
 *   fails or the fetched shell does not match the manifest, later loads can
 *   still use the previous cached shell.
 * - Mobile saved-page navigations (/mobile-saved-page/) are served from cache
 *   first and refreshed in the background.
 * - A shell older than SHELL_MAX_AGE_MS is not served without a network try.
 * - /assets/* are content-hashed: served from cache first.
 * - Fonts and icons are served from cache and refreshed in the background.
 * - /runtime-config.js is served from cache and refreshed in the background,
 *   so the next load gets a changed config.
 * - Auth, API and every other path go straight to the network.
 * - Kill switch: a manifest with `enabled: false` clears the caches and
 *   unregisters this worker.
 */

const SHELL_CACHE = 'memex-app-shell-v1'
const ASSET_CACHE_PREFIX = 'memex-app-assets-'
const RUNTIME_ASSET_CACHE = `${ASSET_CACHE_PREFIX}runtime`
const STATIC_CACHE = 'memex-app-static-v1'
const SAVED_PAGE_CACHE = 'memex-mobile-saved-page-v1'
const RUNTIME_CONFIG_CACHE = 'memex-app-runtime-config-v1'
const RUNTIME_CONFIG_URL = '/runtime-config.js'
const SAVED_PAGE_URL = '/mobile-saved-page/'
const LEGACY_MOBILE_OFFLINE_CACHE = 'memex-mobile-dashboard-runtime-v1'
const SHELL_KEY = '/__memex-app-shell__'
const SHELL_META_KEY = '/__memex-app-shell-meta__'
const VERSION_HEADER = 'X-Memex-Shell-Version'
const CACHED_AT_HEADER = 'X-Memex-Shell-Cached-At'
// This isolate has one SHELL_CACHE name. Instances over the same storage
// share in-flight reads and invalidate the same snapshot.
const shellReads = new WeakMap()
const MANIFEST_URL = '/app-shell/manifest.json'
const MANIFEST_PROTOCOL_VERSION = 1
const SHELL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const RESET_MESSAGE = 'MEMEX_APP_SHELL_RESET'
const WARM_SAVED_PAGE_MESSAGE = 'MEMEX_WARM_MOBILE_SAVED_PAGE'
const LEGACY_WARM_MOBILE_MESSAGE = 'MEMEX_WARM_MOBILE_DASHBOARD_OFFLINE_CACHE'
const OWN_CACHE_PREFIXES = [
    'memex-app-shell-',
    ASSET_CACHE_PREFIX,
    'memex-app-static-',
    'memex-mobile-saved-page-',
    'memex-app-runtime-config-',
]

class AppShellCacheStorage {
    constructor(cacheStorage) {
        this.cacheStorage = cacheStorage
    }

    async readShell() {
        let read = shellReads.get(this.cacheStorage)
        if (!read) {
            read = this.loadShell()
            shellReads.set(this.cacheStorage, read)
        }
        let shell
        try {
            shell = await read
        } finally {
            // Retry misses and failures. A late read must never overwrite a
            // newer snapshot after a write or reset.
            if (!shell && shellReads.get(this.cacheStorage) === read) {
                shellReads.delete(this.cacheStorage)
            }
        }
        return (
            shell && {
                response: new Response(shell.body, shell.init),
                meta: { ...shell.meta },
            }
        )
    }

    async loadShell() {
        const options = { cacheName: SHELL_CACHE }
        const response = await this.cacheStorage.match(SHELL_KEY, options)
        if (!response) {
            return null
        }
        const headers = new Headers(response.headers)
        const version = headers.get(VERSION_HEADER)
        const cachedAt = headers.get(CACHED_AT_HEADER)
        let meta
        if (version !== null && cachedAt !== null) {
            meta = { version, cachedAt: Number(cachedAt) }
        } else {
            const legacy = await this.cacheStorage.match(
                SHELL_META_KEY,
                options,
            )
            if (!legacy) {
                return null
            }
            meta = await legacy.json()
        }
        headers.delete(VERSION_HEADER)
        headers.delete(CACHED_AT_HEADER)
        return {
            body: await response.arrayBuffer(),
            init: {
                status: response.status,
                statusText: response.statusText,
                headers,
            },
            meta,
        }
    }

    async writeShell(body, headers, meta) {
        const cache = await this.cacheStorage.open(SHELL_CACHE)
        await this.storeShell(cache, body, { headers }, meta)
    }

    async storeShell(cache, body, init, meta, renewedRead) {
        const headers = new Headers(init.headers)
        headers.set(VERSION_HEADER, meta.version)
        headers.set(CACHED_AT_HEADER, String(meta.cachedAt))
        await cache.put(SHELL_KEY, new Response(body, { ...init, headers }))
        if (renewedRead && shellReads.get(this.cacheStorage) === renewedRead) {
            shellReads.set(
                this.cacheStorage,
                Promise.resolve({ body, init, meta }),
            )
        } else {
            shellReads.delete(this.cacheStorage)
        }
        await cache.delete(SHELL_META_KEY)
    }

    async renewShell(version, cachedAt) {
        const read = shellReads.get(this.cacheStorage)
        if (!read) {
            return
        }
        const shell = await read
        const cache = await this.cacheStorage.open(SHELL_CACHE)
        if (
            shell?.meta.version === version &&
            shellReads.get(this.cacheStorage) === read
        ) {
            await this.storeShell(
                cache,
                shell.body,
                shell.init,
                { version, cachedAt },
                read,
            )
        }
    }

    async deleteShell() {
        await this.cacheStorage.delete(SHELL_CACHE)
        shellReads.delete(this.cacheStorage)
    }

    match(request, options) {
        return this.cacheStorage.match(request, options)
    }

    async put(cacheName, request, response) {
        const cache = await this.cacheStorage.open(cacheName)
        await cache.put(request, response)
    }

    async deleteAssetCachesExcept(keepCacheNames) {
        const names = await this.cacheStorage.keys()
        await Promise.all(
            names
                .filter(
                    (name) =>
                        name.startsWith(ASSET_CACHE_PREFIX) &&
                        !keepCacheNames.includes(name),
                )
                .map((name) => this.cacheStorage.delete(name)),
        )
    }

    async deleteAll() {
        const names = await this.cacheStorage.keys()
        await Promise.all(
            names
                .filter((name) =>
                    OWN_CACHE_PREFIXES.some((prefix) =>
                        name.startsWith(prefix),
                    ),
                )
                .map((name) =>
                    name === SHELL_CACHE
                        ? this.deleteShell()
                        : this.cacheStorage.delete(name),
                ),
        )
        shellReads.delete(this.cacheStorage)
    }
}

class AppShellNetworkService {
    constructor(fetchImpl) {
        this.fetchImpl = fetchImpl
    }

    fetch(request, init) {
        return this.fetchImpl(request, init)
    }
}

class AppShellBackground {
    constructor({ storage, network, origin, now }) {
        this.storage = storage
        this.network = network
        this.origin = origin
        this.now = now
        this.refreshPromise = null
        this.refreshController = null
        this.resetPromise = null
    }

    isAppNavigation(request, url) {
        return (
            request.mode === 'navigate' &&
            url.origin === this.origin &&
            (url.pathname === '/dashboard' ||
                url.pathname.startsWith('/dashboard/'))
        )
    }

    isSavedPageNavigation(request, url) {
        return (
            request.mode === 'navigate' &&
            url.origin === this.origin &&
            url.pathname.replace(/\/+$/, '') === '/mobile-saved-page'
        )
    }

    isHashedAsset(url) {
        return url.origin === this.origin && url.pathname.startsWith('/assets/')
    }

    isStaticFile(url) {
        return (
            url.origin === this.origin &&
            (url.pathname.startsWith('/public/files/') ||
                /^\/[^/]+\.(?:woff2?|ttf)$/.test(url.pathname))
        )
    }

    isRuntimeConfig(url) {
        return url.origin === this.origin && url.pathname === RUNTIME_CONFIG_URL
    }

    getSavedPageRequest() {
        return new Request(new URL(SAVED_PAGE_URL, this.origin))
    }

    getHtmlAssetUrls(html) {
        const urls = new Set()
        const attributePattern = /(?:src|href)=["']([^"']+)["']/gi
        let match

        while ((match = attributePattern.exec(html))) {
            const value = match[1]
            if (!value) {
                continue
            }
            const url = new URL(value, this.origin)
            if (this.isHashedAsset(url)) {
                urls.add(url.toString())
            }
        }

        return [...urls]
    }

    async cacheSavedPageResponse(response) {
        const contentType = response.headers.get('Content-Type') ?? ''
        if (!response.ok || !contentType.includes('text/html')) {
            return
        }
        const cacheRequest = this.getSavedPageRequest()
        await this.storage.put(SAVED_PAGE_CACHE, cacheRequest, response.clone())
        const html = await response.text()
        await Promise.all(
            this.getHtmlAssetUrls(html).map(async (assetUrl) => {
                try {
                    const request = new Request(assetUrl)
                    if (await this.storage.match(request)) {
                        return
                    }
                    const assetResponse = await this.network.fetch(request)
                    if (
                        assetResponse.status === 200 &&
                        assetResponse.type === 'basic'
                    ) {
                        await this.storage.put(
                            RUNTIME_ASSET_CACHE,
                            request,
                            assetResponse,
                        )
                    }
                } catch {
                    // An individual asset miss must not block warming the saved page.
                }
            }),
        )
    }

    async warmSavedPage() {
        const response = await this.network.fetch(this.getSavedPageRequest(), {
            cache: 'no-store',
        })
        await this.cacheSavedPageResponse(response)
    }

    async handleSavedPageNavigation(request, waitUntil) {
        const cacheRequest = this.getSavedPageRequest()
        const cached = await this.storage.match(cacheRequest, {
            cacheName: SAVED_PAGE_CACHE,
        })
        const network = this.network
            .fetch(request)
            .then((response) => {
                waitUntil(this.cacheSavedPageResponse(response.clone()))
                return response
            })
            .catch(() => undefined)
        if (cached) {
            waitUntil(network)
            return cached
        }
        return (await network) ?? Response.error()
    }

    async handleNavigation(request, url, waitUntil) {
        if (url.searchParams.has('swBypass')) {
            return this.network.fetch(request)
        }
        const cached = await this.storage.readShell()
        const isFresh =
            cached != null &&
            this.now() - cached.meta.cachedAt < SHELL_MAX_AGE_MS
        if (isFresh) {
            waitUntil(this.refreshShellLogged())
            return cached.response
        }
        try {
            const response = await this.network.fetch(request)
            waitUntil(this.refreshShellLogged())
            return response
        } catch (error) {
            if (cached) {
                return cached.response
            }
            throw error
        }
    }

    refreshShellLogged() {
        return this.refreshShell().catch((error) => {
            // The cached version keeps running; the next load tries again.
            console.error('App shell refresh failed', error)
        })
    }

    /** Caches the deployed version's assets, then switches the cached shell. */
    refreshShell() {
        if (this.resetPromise) {
            return this.resetPromise
        }
        if (!this.refreshPromise) {
            this.refreshController = new AbortController()
            const { signal } = this.refreshController
            this.refreshPromise = this.refreshShellOnce(signal)
                .catch((error) => {
                    if (!signal.aborted || error !== signal.reason) {
                        throw error
                    }
                })
                .finally(() => {
                    this.refreshPromise = null
                    this.refreshController = null
                })
        }
        return this.refreshPromise
    }

    async readManifest(signal) {
        const manifestResponse = await this.network.fetch(MANIFEST_URL, {
            cache: 'no-store',
            signal,
        })
        const contentType = manifestResponse.headers.get('Content-Type') ?? ''
        if (!manifestResponse.ok || !contentType.includes('application/json')) {
            return
        }
        return manifestResponse.json()
    }

    async installAssetRoutes(event) {
        const manifest = await this.readManifest()
        if (
            !manifest ||
            manifest.enabled === false ||
            manifest.protocolVersion !== MANIFEST_PROTOCOL_VERSION
        ) {
            return
        }
        // The build emits root-relative paths. Only use literal URLPattern
        // characters so a filename can never broaden a route.
        const paths = manifest.assets.filter(
            (path) =>
                /^\/assets\/[\w./-]+$/.test(path) &&
                new URL(path, this.origin).pathname === path,
        )
        if (paths.length) {
            await this.precacheAssets(manifest.version, paths)
            await event.addRoutes(
                paths.map((path) => ({
                    condition: {
                        urlPattern: {
                            baseURL: this.origin,
                            pathname: path,
                            search: '',
                        },
                        requestMethod: 'GET',
                    },
                    // Shared hashes can move between versioned caches.
                    source: 'cache',
                })),
            )
        }
    }

    async refreshShellOnce(signal) {
        const manifest = await this.readManifest(signal)
        if (!manifest || signal.aborted) {
            return
        }
        if (manifest.enabled === false) {
            await this.storage.deleteAll()
            await self.registration.unregister()
            return
        }
        if (manifest.protocolVersion !== MANIFEST_PROTOCOL_VERSION) {
            await this.storage.deleteShell()
            return
        }
        const cached = await this.storage.readShell()
        if (signal.aborted) {
            return
        }
        if (cached?.meta.version === manifest.version) {
            await this.storage.renewShell(manifest.version, this.now())
            return
        }

        const assetCacheName = await this.precacheAssets(
            manifest.version,
            manifest.assets,
            signal,
        )

        const shellResponse = await this.network.fetch(manifest.shellUrl, {
            cache: 'no-store',
            credentials: 'same-origin',
            signal,
        })
        const contentType = shellResponse.headers.get('Content-Type') ?? ''
        if (!shellResponse.ok || !contentType.includes('text/html')) {
            return
        }
        const body = await shellResponse.text()
        // A deploy between the manifest and the shell request: wait for the
        // next load rather than cache a shell whose assets are not cached.
        if (
            signal.aborted ||
            !manifest.entryUrls.every((entryUrl) => body.includes(entryUrl))
        ) {
            return
        }
        await this.storage.writeShell(
            body,
            { 'Content-Type': contentType },
            { version: manifest.version, cachedAt: this.now() },
        )
        await this.storage.deleteAssetCachesExcept([
            assetCacheName,
            RUNTIME_ASSET_CACHE,
            ...(cached ? [`${ASSET_CACHE_PREFIX}${cached.meta.version}`] : []),
        ])
    }

    async precacheAssets(version, assets, signal) {
        const assetCacheName = `${ASSET_CACHE_PREFIX}${version}`
        await Promise.all(
            assets.map(async (assetUrl) => {
                const request = new Request(new URL(assetUrl, this.origin))
                // Activation often finds the install already warmed this version.
                if (
                    await this.storage.match(request, {
                        cacheName: assetCacheName,
                    })
                ) {
                    return
                }
                const existing = await this.storage.match(request)
                const response =
                    existing ?? (await this.network.fetch(request, { signal }))
                if (!response.ok) {
                    throw new Error(`App shell asset failed: ${assetUrl}`)
                }
                await this.storage.put(assetCacheName, request, response)
            }),
        )

        return assetCacheName
    }

    async handleHashedAsset(request, waitUntil) {
        const cached = await this.storage.match(request)
        if (cached) {
            return cached
        }
        const response = await this.network.fetch(request)
        if (response.status === 200 && response.type === 'basic') {
            waitUntil(
                this.storage.put(
                    RUNTIME_ASSET_CACHE,
                    request,
                    response.clone(),
                ),
            )
        }
        return response
    }

    async handleStaticFile(request, waitUntil) {
        const cached = await this.storage.match(request)
        const network = this.network.fetch(request).then((response) => {
            if (response.ok && response.type === 'basic') {
                waitUntil(
                    this.storage.put(STATIC_CACHE, request, response.clone()),
                )
            }
            return response
        })
        if (cached) {
            waitUntil(network.catch(() => undefined))
            return cached
        }
        return network
    }

    async handleRuntimeConfig(request, waitUntil) {
        const cacheRequest = new Request(
            new URL(RUNTIME_CONFIG_URL, this.origin),
        )
        const cached = await this.storage.match(cacheRequest, {
            cacheName: RUNTIME_CONFIG_CACHE,
        })
        const network = this.network
            .fetch(request, { cache: 'no-store' })
            .then((response) => {
                const contentType = response.headers.get('Content-Type') ?? ''
                if (
                    response.status === 200 &&
                    response.type === 'basic' &&
                    contentType.includes('javascript')
                ) {
                    waitUntil(
                        this.storage.put(
                            RUNTIME_CONFIG_CACHE,
                            cacheRequest,
                            response.clone(),
                        ),
                    )
                }
                return response
            })
        if (cached) {
            waitUntil(network.catch(() => undefined))
            return cached
        }
        return network
    }

    reset() {
        this.refreshController?.abort()
        this.resetPromise ??= Promise.allSettled([this.refreshPromise])
            .then(() => this.storage.deleteShell())
            .finally(() => {
                this.resetPromise = null
            })
        return this.resetPromise
    }
}

const background = new AppShellBackground({
    storage: new AppShellCacheStorage(caches),
    network: new AppShellNetworkService(fetch.bind(self)),
    origin: self.location.origin,
    now: () => Date.now(),
})

self.addEventListener('install', (event) => {
    if (typeof event.addRoutes === 'function') {
        event.waitUntil(
            background.installAssetRoutes(event).catch((error) => {
                console.warn('App shell native asset routes unavailable', error)
            }),
        )
    }
    event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
    // The first load ran before this worker took control: warm the shell now
    // so the next load already starts from the cache.
    event.waitUntil(
        Promise.all([
            self.clients.claim(),
            background.refreshShellLogged(),
            caches.delete(LEGACY_MOBILE_OFFLINE_CACHE).catch(() => false),
        ]),
    )
})

self.addEventListener('message', (event) => {
    const messageType = event.data?.type
    if (messageType === RESET_MESSAGE) {
        event.waitUntil(
            background.reset().then(() => event.ports[0]?.postMessage('done')),
        )
        return
    }
    if (
        messageType === WARM_SAVED_PAGE_MESSAGE ||
        messageType === LEGACY_WARM_MOBILE_MESSAGE
    ) {
        event.waitUntil(
            background.warmSavedPage().catch(() => {
                // Saved-page warming is best-effort and must not disrupt the app shell.
            }),
        )
    }
})

self.addEventListener('fetch', (event) => {
    const request = event.request
    if (request.method !== 'GET') {
        return
    }
    const url = new URL(request.url)
    const waitUntil = (promise) => event.waitUntil(promise)

    if (background.isSavedPageNavigation(request, url)) {
        event.respondWith(
            background.handleSavedPageNavigation(request, waitUntil),
        )
        return
    }
    if (background.isAppNavigation(request, url)) {
        event.respondWith(background.handleNavigation(request, url, waitUntil))
        return
    }
    if (background.isHashedAsset(url)) {
        event.respondWith(background.handleHashedAsset(request, waitUntil))
        return
    }
    if (background.isRuntimeConfig(url)) {
        event.respondWith(background.handleRuntimeConfig(request, waitUntil))
        return
    }
    if (background.isStaticFile(url)) {
        event.respondWith(background.handleStaticFile(request, waitUntil))
    }
})

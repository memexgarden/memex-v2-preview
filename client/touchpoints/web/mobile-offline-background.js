class MobileOfflineBackground {
    constructor({ storage, service, origin }) {
        this.storage = storage
        this.service = service
        this.origin = origin
        this.dashboardWarmUrl = '/dashboard?mobileApp=1'
        this.dashboardPathPrefix = '/dashboard'
        this.savedPageUrl = '/mobile-saved-page/'
    }

    isSameOriginUrl(url) {
        return url.origin === this.origin
    }

    isDashboardNavigation(request) {
        const url = new URL(request.url)
        return (
            request.mode === 'navigate' &&
            url.pathname.startsWith(this.dashboardPathPrefix)
        )
    }

    isSavedPageUrl(url) {
        return url.pathname.replace(/\/+$/, '') === '/mobile-saved-page'
    }

    isSavedPageNavigation(request) {
        return (
            request.mode === 'navigate' &&
            this.isSavedPageUrl(new URL(request.url))
        )
    }

    getSavedPageRequest() {
        return new Request(new URL(this.savedPageUrl, this.origin))
    }

    isDashboardRuntimeAsset(request) {
        const url = new URL(request.url)
        return this.isSameOriginUrl(url) && url.pathname.startsWith('/assets/')
    }

    getDashboardWarmRequest() {
        return new Request(new URL(this.dashboardWarmUrl, this.origin))
    }

    getDashboardAssetUrls(html) {
        const urls = new Set()
        const attributePattern = /(?:src|href)=["']([^"']+)["']/gi
        let match

        while ((match = attributePattern.exec(html))) {
            const value = match[1]
            if (!value) {
                continue
            }

            const url = new URL(value, this.origin)
            if (this.isDashboardRuntimeAsset(new Request(url))) {
                urls.add(url.toString())
            }
        }

        return [...urls]
    }

    async cacheDashboardResponse(request, response) {
        if (!response.ok) {
            return
        }

        await this.storage.put(request, response.clone())
        if (
            !this.isDashboardNavigation(request) &&
            !this.isSavedPageUrl(new URL(request.url))
        ) {
            return
        }

        const html = await response.text()
        await Promise.all(
            this.getDashboardAssetUrls(html).map(async (url) => {
                try {
                    const assetResponse = await this.service.fetch(url, {
                        cache: 'no-store',
                    })
                    if (assetResponse.ok) {
                        await this.storage.put(url, assetResponse)
                    }
                } catch {
                    // An individual lazy asset must not prevent the shell cache from warming.
                }
            }),
        )
    }

    async warmDashboardRuntime() {
        const request = this.getDashboardWarmRequest()
        const response = await this.service.fetch(request, {
            cache: 'no-store',
        })
        await this.cacheDashboardResponse(request, response)
    }

    async warmSavedPage() {
        const request = this.getSavedPageRequest()
        const response = await this.service.fetch(request, {
            cache: 'no-store',
        })
        await this.cacheDashboardResponse(request, response)
    }

    // The saved screen opens right after a share, so it comes from the cache
    // when there is one and the network refreshes it for the next share.
    async fetchSavedPageNavigation(request) {
        const cacheRequest = this.getSavedPageRequest()
        const cached = await this.storage.match(cacheRequest)
        const network = this.service.fetch(request).catch(() => undefined)
        const backgroundTask = network.then((response) => {
            if (response) {
                return this.cacheDashboardResponse(
                    cacheRequest,
                    response.clone(),
                )
            }
        })

        return {
            response: cached ?? (await network) ?? Response.error(),
            backgroundTask,
        }
    }

    async fetchDashboardNavigation(request) {
        const cached =
            (await this.storage.match(request)) ??
            (await this.storage.match(this.getDashboardWarmRequest()))
        const network = this.service.fetch(request).catch(() => undefined)
        const backgroundTask = network.then((response) => {
            if (response) {
                return this.cacheDashboardResponse(request, response.clone())
            }
        })

        return {
            response: cached ?? (await network) ?? Response.error(),
            backgroundTask,
        }
    }

    async fetchDashboardRuntimeAsset(request) {
        const cached = await this.storage.match(request)
        const network = this.service.fetch(request).catch(() => undefined)
        const backgroundTask = network.then((response) => {
            if (response?.ok) {
                return this.storage.put(request, response.clone())
            }
        })

        return {
            response: cached ?? (await network) ?? Response.error(),
            backgroundTask,
        }
    }
}

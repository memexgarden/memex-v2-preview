class MobileOfflineCacheStorage {
    constructor(cacheStorage, cacheName) {
        this.cacheStorage = cacheStorage
        this.cacheName = cacheName
    }

    async match(request) {
        const cache = await this.cacheStorage.open(this.cacheName)
        return cache.match(request)
    }

    async put(request, response) {
        const cache = await this.cacheStorage.open(this.cacheName)
        await cache.put(request, response)
    }
}

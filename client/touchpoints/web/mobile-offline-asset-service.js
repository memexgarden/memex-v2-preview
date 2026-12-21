class MobileOfflineAssetService {
    constructor(fetchImpl) {
        this.fetchImpl = fetchImpl
    }

    fetch(request, init) {
        return this.fetchImpl(request, init)
    }
}

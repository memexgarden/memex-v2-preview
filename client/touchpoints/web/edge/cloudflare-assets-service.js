export class CloudflareAssetsService {
    constructor(assetsBinding) {
        this.assetsBinding = assetsBinding
    }

    fetch(request) {
        return this.assetsBinding.fetch(request)
    }
}

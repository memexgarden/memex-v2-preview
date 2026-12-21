export interface TwitterVideoSummaryAssetServiceInterface {
    fetchSvg(url: string): Promise<string>
}

export interface TwitterVideoSummaryAssetServiceDeps {
    fetch: typeof fetch
}

export class TwitterVideoSummaryAssetService implements TwitterVideoSummaryAssetServiceInterface {
    constructor(private readonly deps: TwitterVideoSummaryAssetServiceDeps) {}

    async fetchSvg(url: string): Promise<string> {
        const response = await this.deps.fetch(url)
        if (!response.ok) {
            throw new Error(
                `Failed to load Twitter video summary asset: ${response.status} ${response.statusText}`,
            )
        }

        return response.text()
    }
}

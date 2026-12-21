export interface FaviconManifest {
    icons?: FaviconManifestIcon[]
}

export interface FaviconManifestIcon {
    src: string
    type?: string
    sizes?: string
}

export interface FaviconDiscoveryServiceInterface {
    fetchDuckDuckGoIconUrl(
        url: string,
        signal?: AbortSignal,
    ): Promise<string | null>
    fetchPageHtml(url: string, signal?: AbortSignal): Promise<string | null>
    fetchManifest(
        url: string,
        signal?: AbortSignal,
    ): Promise<FaviconManifest | null>
    fetchFaviconData(
        url: string,
        options: {
            signal?: AbortSignal
            acceptKnownImageExtension: boolean
            logFailures?: boolean
        },
    ): Promise<string | null>
    verifyFaviconUrl(url: string, signal?: AbortSignal): Promise<boolean>
}

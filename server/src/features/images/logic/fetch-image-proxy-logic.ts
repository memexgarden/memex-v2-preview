import { resolveMemexPublicEndpoints } from '@app/common/features/self-hosting/endpoints'
import type {
    ImagesFetchedBase64Asset,
    ImagesServiceInterface,
} from '../services/types'
import type { FetchImageProxyInput, FetchImageProxyOutput } from '../types'

const LOCAL_EDGE_HOSTS = new Set([
    '127.0.0.1',
    'localhost',
    '0.0.0.0',
    '10.0.2.2',
])
const IMAGE_PROXY_CACHE_MAX_ENCODED_BYTES = 32 * 1024 * 1024
const IMAGE_PROXY_MAX_IN_FLIGHT_REQUESTS = 32

export class FetchImageProxyLogic {
    private readonly imageProxyCache = new Map<
        string,
        ImagesFetchedBase64Asset & { expiresAt: number }
    >()
    private readonly inFlightImageProxyRequests = new Map<
        string,
        Promise<ImagesFetchedBase64Asset>
    >()

    constructor(
        private readonly deps: {
            images: ImagesServiceInterface
            functionsUrl: string
        },
    ) {}

    async execute(params: {
        input: FetchImageProxyInput
        getApiUrl: () => string
    }): Promise<FetchImageProxyOutput> {
        const resolvedUrl = this.resolveUrl(params.input.url, params.getApiUrl)
        return this.fetchCachedImageProxyAsset(resolvedUrl)
    }

    resolveUrl(url: string, getApiUrl: () => string): string {
        let parsed: URL
        try {
            parsed = new URL(url)
        } catch {
            return url
        }
        if (!LOCAL_EDGE_HOSTS.has(parsed.hostname.toLowerCase())) {
            return url
        }
        const match = parsed.pathname.match(
            /\/api\/v1\/functions\/public-image(\/.*)?$/,
        )
        if (match == null) {
            return url
        }
        return `${this.getInternalFunctionsBaseUrl(getApiUrl)}/public-image${
            match[1] ?? ''
        }${parsed.search}`
    }

    private getInternalFunctionsBaseUrl(getApiUrl: () => string): string {
        const { functionsUrl } = this.deps
        if (functionsUrl) return functionsUrl
        const apiUrl = getApiUrl().trim()
        if (!apiUrl) {
            throw new Error(
                'fetch-image-proxy needs MEMEX_FUNCTIONS_URL or a public origin to reach public-image',
            )
        }
        return resolveMemexPublicEndpoints(apiUrl).functionsUrl
    }

    private evictImageProxyCache(): void {
        let cachedBytes = 0
        for (const entry of this.imageProxyCache.values()) {
            cachedBytes += entry.bytesBase64.length
        }

        for (const key of this.imageProxyCache.keys()) {
            if (
                this.imageProxyCache.size <= 64 &&
                cachedBytes <= IMAGE_PROXY_CACHE_MAX_ENCODED_BYTES
            ) {
                return
            }
            cachedBytes -=
                this.imageProxyCache.get(key)?.bytesBase64.length ?? 0
            this.imageProxyCache.delete(key)
        }
    }

    private async fetchCachedImageProxyAsset(
        sourceUrl: string,
    ): Promise<ImagesFetchedBase64Asset> {
        const cached = this.imageProxyCache.get(sourceUrl)
        if (cached != null && cached.expiresAt > Date.now()) {
            return cloneBase64Asset(cached)
        }
        if (cached != null) {
            this.imageProxyCache.delete(sourceUrl)
        }

        const existing = this.inFlightImageProxyRequests.get(sourceUrl)
        if (existing != null) {
            return cloneBase64Asset(await existing)
        }
        if (
            this.inFlightImageProxyRequests.size >=
            IMAGE_PROXY_MAX_IN_FLIGHT_REQUESTS
        ) {
            throw new Error('Image proxy is busy')
        }

        const request = (async () => {
            const controller = new AbortController()
            const timeoutId = setTimeout(() => controller.abort(), 15_000)
            try {
                const output = await this.deps.images.fetchImageProxyAsset(
                    sourceUrl,
                    controller.signal,
                )
                this.imageProxyCache.set(sourceUrl, {
                    ...cloneBase64Asset(output),
                    expiresAt: Date.now() + 30_000,
                })
                this.evictImageProxyCache()
                return output
            } finally {
                clearTimeout(timeoutId)
                this.inFlightImageProxyRequests.delete(sourceUrl)
            }
        })()
        this.inFlightImageProxyRequests.set(sourceUrl, request)
        return cloneBase64Asset(await request)
    }
}

function cloneBase64Asset(
    asset: ImagesFetchedBase64Asset,
): ImagesFetchedBase64Asset {
    return { bytesBase64: asset.bytesBase64, mimeType: asset.mimeType }
}

import { resolveMemexApiUrl } from '@app/common/features/self-hosting/endpoints'

const DEFAULT_LOCAL_MEDIA_TRANSCRIPTION_SERVICE_URL =
    'http://127.0.0.1:8082/transcribe'
const RAILWAY_IMAGE_OPTIMIZATION_TIMEOUT_MS = 45_000

export type RemoteImageAsset = {
    bytes: Uint8Array
    contentType: string
}

export interface ContentEnrichmentServiceInterface {
    fetchRemoteImageAsset(params: {
        sourceUrl: string
        failureMessage: string
    }): Promise<RemoteImageAsset>
    optimizeRemoteImage(params: {
        sourceUrl: string
        storagePath: string
        signedUploadUrl: string
        quality: number
        maxDimension: number
    }): Promise<void>
}

export class ContentEnrichmentService implements ContentEnrichmentServiceInterface {
    constructor(
        private readonly deps: {
            fetch: typeof fetch
            fetchRasterImage: (
                sourceUrl: string,
                options: {
                    failureMessage: string
                    headers: Record<string, string>
                },
            ) => Promise<RemoteImageAsset>
            imageOptimization: {
                publicOrigin: string
                baseUrl: string
                useLocalService: boolean
                token: string
            }
        },
    ) {}

    async fetchRemoteImageAsset(params: {
        sourceUrl: string
        failureMessage: string
    }): Promise<RemoteImageAsset> {
        return this.deps.fetchRasterImage(params.sourceUrl, {
            failureMessage: params.failureMessage,
            headers: {
                Accept: 'image/webp,image/*,*/*;q=0.8',
                'User-Agent':
                    'Mozilla/5.0 (compatible; MemexBot/1.0; +https://memex.garden)',
            },
        })
    }

    async optimizeRemoteImage(params: {
        sourceUrl: string
        storagePath: string
        signedUploadUrl: string
        quality: number
        maxDimension: number
    }): Promise<void> {
        const controller = new AbortController()
        const timeoutHandle = setTimeout(() => {
            controller.abort()
        }, RAILWAY_IMAGE_OPTIMIZATION_TIMEOUT_MS)

        try {
            const response = await this.deps.fetch(
                this.resolveRailwayImageOptimizationUrl(),
                {
                    method: 'POST',
                    headers: {
                        authorization: `Bearer ${this.resolveRailwayImageOptimizationToken()}`,
                        'content-type': 'application/json',
                    },
                    signal: controller.signal,
                    body: JSON.stringify({
                        sourceUrl: params.sourceUrl,
                        bucket: 'images',
                        path: params.storagePath,
                        signedUploadUrl: params.signedUploadUrl,
                        quality: params.quality,
                        maxWidth: params.maxDimension,
                        maxHeight: params.maxDimension,
                        upsert: true,
                    }),
                },
            )

            if (!response.ok) {
                const responseText = await response.text().catch(() => '')
                throw new Error(
                    `Railway image optimization failed with status ${response.status}: ${responseText.trim()}`,
                )
            }
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                throw new Error(
                    `Railway image optimization timed out after ${RAILWAY_IMAGE_OPTIMIZATION_TIMEOUT_MS}ms`,
                )
            }
            throw error
        } finally {
            clearTimeout(timeoutHandle)
        }
    }

    private resolveRailwayImageOptimizationUrl(): string {
        const config = this.deps.imageOptimization
        const defaultProductionUrl = resolveMemexApiUrl(
            config.publicOrigin,
            'transcription/transcribe',
        )
        const baseUrl =
            config.baseUrl ||
            (config.useLocalService
                ? DEFAULT_LOCAL_MEDIA_TRANSCRIPTION_SERVICE_URL
                : defaultProductionUrl)
        const url = new URL(baseUrl)
        const routePrefix = url.pathname.startsWith('/api/transcription/')
            ? '/api/transcription'
            : url.pathname.startsWith('/transcription/')
              ? '/transcription'
              : ''
        url.pathname = `${routePrefix}/convert-remote-image-to-webp`
        url.search = ''
        url.hash = ''
        return url.toString()
    }

    private resolveRailwayImageOptimizationToken(): string {
        const token = this.deps.imageOptimization.token
        if (!token) {
            throw new Error('Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN')
        }
        return token
    }
}

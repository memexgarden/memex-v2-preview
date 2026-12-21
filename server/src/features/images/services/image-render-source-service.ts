import {
    ImageRenderSourceFetchError,
    type ImageRenderSourceFetchResult,
    type ImageRenderSourceServiceInterface,
} from './types'

export class ImageRenderSourceService implements ImageRenderSourceServiceInterface {
    constructor(private readonly fetchFn: typeof globalThis.fetch = fetch) {}

    async fetchSourceImage(params: {
        sourceUrl: string
        maxBytes: number
        timeoutMs: number
        signal?: AbortSignal
    }): Promise<ImageRenderSourceFetchResult> {
        const controller = new AbortController()
        let timedOut = false
        const timeoutId = setTimeout(() => {
            timedOut = true
            controller.abort()
        }, params.timeoutMs)

        const handleCallerAbort = () => controller.abort()
        if (params.signal) {
            if (params.signal.aborted) {
                clearTimeout(timeoutId)
                throw new ImageRenderSourceFetchError(
                    499,
                    'RequestAborted',
                    'Image render request was aborted',
                )
            }
            params.signal.addEventListener('abort', handleCallerAbort, {
                once: true,
            })
        }

        let response: Response
        try {
            response = await this.fetchFn(params.sourceUrl, {
                method: 'GET',
                redirect: 'follow',
                signal: controller.signal,
            })
        } catch (error) {
            clearTimeout(timeoutId)
            params.signal?.removeEventListener('abort', handleCallerAbort)
            if (timedOut) {
                throw new ImageRenderSourceFetchError(
                    504,
                    'SourceFetchTimeout',
                    'Timed out fetching source image',
                )
            }
            if (params.signal?.aborted) {
                throw new ImageRenderSourceFetchError(
                    499,
                    'RequestAborted',
                    'Image render request was aborted',
                )
            }
            throw new ImageRenderSourceFetchError(
                502,
                'SourceFetchFailed',
                error instanceof Error
                    ? `Failed to fetch source image: ${error.message}`
                    : 'Failed to fetch source image',
            )
        }

        try {
            if (response.status === 404) {
                await response.body?.cancel().catch(() => {})
                throw new ImageRenderSourceFetchError(
                    404,
                    'SourceNotFound',
                    'Source image not found',
                )
            }
            if (!response.ok) {
                await response.body?.cancel().catch(() => {})
                throw new ImageRenderSourceFetchError(
                    502,
                    'SourceFetchFailed',
                    `Failed to fetch source image (status ${response.status})`,
                )
            }

            const declaredLength = Number(
                response.headers.get('content-length'),
            )
            if (
                Number.isFinite(declaredLength) &&
                declaredLength > params.maxBytes
            ) {
                await response.body?.cancel().catch(() => {})
                throw new ImageRenderSourceFetchError(
                    413,
                    'SourceTooLarge',
                    `Source image exceeds maximum size of ${params.maxBytes} bytes`,
                )
            }

            const chunks: Buffer[] = []
            let totalBytes = 0
            if (response.body) {
                for await (const chunk of response.body) {
                    const buffer = Buffer.isBuffer(chunk)
                        ? chunk
                        : Buffer.from(chunk)
                    totalBytes += buffer.byteLength
                    if (totalBytes > params.maxBytes) {
                        throw new ImageRenderSourceFetchError(
                            413,
                            'SourceTooLarge',
                            `Source image exceeds maximum size of ${params.maxBytes} bytes`,
                        )
                    }
                    chunks.push(buffer)
                }
            }

            return {
                bytes: Buffer.concat(chunks, totalBytes),
                contentType: response.headers.get('content-type'),
                etag: response.headers.get('etag'),
                lastModified: response.headers.get('last-modified'),
            }
        } catch (error) {
            if (error instanceof ImageRenderSourceFetchError) {
                throw error
            }
            if (timedOut) {
                throw new ImageRenderSourceFetchError(
                    504,
                    'SourceFetchTimeout',
                    'Timed out reading source image',
                )
            }
            if (params.signal?.aborted) {
                throw new ImageRenderSourceFetchError(
                    499,
                    'RequestAborted',
                    'Image render request was aborted',
                )
            }
            throw new ImageRenderSourceFetchError(
                502,
                'SourceFetchFailed',
                error instanceof Error
                    ? `Failed to read source image: ${error.message}`
                    : 'Failed to read source image',
            )
        } finally {
            clearTimeout(timeoutId)
            params.signal?.removeEventListener('abort', handleCallerAbort)
        }
    }
}

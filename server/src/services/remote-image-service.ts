import { arrayBufferToBase64 } from '@app/common/utils/blob-utils'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { sniffRasterImageMimeType } from '~/features/core/utils/raster-image/types'
import {
    SafeOutboundRequestService,
    type SafeOutboundRequestServiceInterface,
} from './safe-outbound-request-service'

const REMOTE_IMAGE_MAX_BYTES = 20 * 1024 * 1024
const REMOTE_IMAGE_TIMEOUT_MS = 30_000

export type RemoteRasterImage = {
    bytes: Uint8Array
    contentType: string
}

/**
 * Fetches a provider or page image for storage. The stored type always comes
 * from the bytes, because the response headers are remote-controlled.
 */
export async function fetchRemoteRasterImage(
    outbound: SafeOutboundRequestServiceInterface,
    sourceUrl: string,
    params: { failureMessage: string; headers?: Record<string, string> },
): Promise<RemoteRasterImage> {
    const { status, bytes } = await outbound.fetchBytes(sourceUrl, {
        allowedProtocols: ['http:', 'https:'],
        headers: params.headers,
        maxResponseBytes: REMOTE_IMAGE_MAX_BYTES,
        timeoutMs: REMOTE_IMAGE_TIMEOUT_MS,
    })
    if (status < 200 || status >= 300) {
        throw new Error(`${params.failureMessage} (status ${status})`)
    }

    const contentType = sniffRasterImageMimeType(bytes)
    if (!contentType) {
        throw new Error('Remote asset is not a supported raster image')
    }
    return { bytes, contentType }
}

export interface RemoteImageServiceInterface {
    downloadAsBase64(
        url: string,
    ): Promise<{ bytesBase64: string; mimeType: string } | undefined>
}

export class RemoteImageService implements RemoteImageServiceInterface {
    private readonly outbound: SafeOutboundRequestService

    constructor(
        private readonly deps: {
            fetch: typeof globalThis.fetch
            logger: LoggerServiceInterface
        },
    ) {
        this.outbound = new SafeOutboundRequestService(deps.fetch)
    }

    async downloadAsBase64(
        url: string,
    ): Promise<{ bytesBase64: string; mimeType: string } | undefined> {
        try {
            const { bytes, contentType } = await fetchRemoteRasterImage(
                this.outbound,
                url,
                {
                    failureMessage: 'Failed to fetch remote image',
                    headers: { Accept: 'image/webp,image/*,*/*;q=0.8' },
                },
            )
            return {
                bytesBase64: arrayBufferToBase64(bytes),
                mimeType: contentType,
            }
        } catch (error) {
            this.deps.logger.error('Failed to download image', { error })
            return undefined
        }
    }
}

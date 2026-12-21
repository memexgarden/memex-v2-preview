import { fetchRemoteRasterImage } from '../../../services/remote-image-service'
import { SafeOutboundRequestService } from '../../../services/safe-outbound-request-service'

import type { SocialRemoteImageAsset, SocialServiceInterface } from '../types'

const REMOTE_IMAGE_REQUEST_HEADERS = {
    'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
}

function normalizeSourceUrl(value: string): string {
    return value.startsWith('//') ? `https:${value}` : value
}

export class SocialService implements SocialServiceInterface {
    private readonly outbound: SafeOutboundRequestService

    constructor(fetchFn: typeof fetch) {
        this.outbound = new SafeOutboundRequestService(fetchFn)
    }

    async fetchRemoteImageAsset(
        sourceUrl: string,
    ): Promise<SocialRemoteImageAsset> {
        return fetchRemoteRasterImage(
            this.outbound,
            normalizeSourceUrl(sourceUrl),
            {
                failureMessage: 'Failed to fetch remote image asset',
                headers: REMOTE_IMAGE_REQUEST_HEADERS,
            },
        )
    }
}

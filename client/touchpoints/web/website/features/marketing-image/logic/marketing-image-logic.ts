import { arrayBufferToBase64 } from '@app/common/utils/blob-utils'
import type { MarketingImageServiceInterface } from '../types'

const isWebsitePublicImagePath = (pathname: string): boolean =>
    pathname.startsWith('/public/files/images/') ||
    pathname.startsWith('/files/images/') ||
    pathname.startsWith('/images/')

export class MarketingImageLogic {
    constructor(private readonly images: MarketingImageServiceInterface) {}

    async fetchImage(params: {
        url: string
        websiteUrl: string
    }): Promise<{ bytesBase64: string; mimeType: string }> {
        const websiteUrl = new URL(params.websiteUrl)
        const imageUrl = new URL(params.url, websiteUrl)
        if (
            imageUrl.origin !== websiteUrl.origin ||
            !isWebsitePublicImagePath(imageUrl.pathname)
        ) {
            throw new Error('Unsupported marketing image URL')
        }

        const response = await this.images.fetchImage(imageUrl.href)
        if (!response.ok) {
            throw new Error(
                `Unable to fetch marketing image: ${response.status}`,
            )
        }

        const mimeType =
            response.headers.get('content-type')?.split(';')[0] ??
            'application/octet-stream'
        if (!mimeType.startsWith('image/')) {
            throw new Error(
                `Unsupported marketing image MIME type: ${mimeType}`,
            )
        }

        return {
            bytesBase64: arrayBufferToBase64(await response.arrayBuffer()),
            mimeType,
        }
    }
}

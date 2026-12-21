import type {
    ContentEntity,
    ImageContentEntity,
    SelectorEntity,
    TextChunkSelectorEntity,
    TextSelectorEntity,
} from '../types'
import { getPublicPdfImageSelectorImageUrl } from '@app/common/utils/image-url'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'

export function getKindleReaderUrl(
    entity: Extract<ContentEntity, { type: 'book' | 'audiobook' }>,
): string | undefined {
    const kindleId =
        entity.kindle?.asin?.trim() ||
        entity.kindle?.kindle_book_id?.trim() ||
        entity.external_id?.split(':').at(-1)?.trim()
    if (!kindleId || !/^[A-Z0-9]{10}$/i.test(kindleId)) {
        return undefined
    }

    const marketplaceDomain =
        entity.kindle?.marketplace_domain?.trim().toLowerCase() || 'amazon.com'
    return `https://read.${marketplaceDomain}/?asin=${encodeURIComponent(
        kindleId.toUpperCase(),
    )}`
}

function isPdfExtractedImageSelector(
    selector: SelectorEntity,
    targetEntity?: ContentEntity,
): boolean {
    return (
        selector.selector_type === 'image' &&
        (targetEntity?.type === 'pdf' ||
            (selector as { asset_type?: unknown }).asset_type ===
                'extracted_raster' ||
            typeof (selector as { pageStart?: unknown }).pageStart ===
                'number' ||
            typeof (selector as { pageEnd?: unknown }).pageEnd === 'number')
    )
}

export function getPdfImageSelectorUrl(
    selector: SelectorEntity,
    runtimeConfig: ImageUrlRuntimeConfig,
    targetEntity?: ContentEntity,
): string | undefined {
    if (!isPdfExtractedImageSelector(selector, targetEntity)) {
        return undefined
    }

    return getPublicPdfImageSelectorImageUrl(
        {
            pdfContentEntityId: selector.target_id,
            imageSelectorContentEntityId: selector.id,
        },
        runtimeConfig,
    )
}

export function appendTimeQueryParam(url: string, startTime: number): string {
    const normalizedStartTime = Math.max(0, Math.floor(startTime))
    if (!Number.isFinite(normalizedStartTime)) {
        return url
    }

    try {
        const parsedUrl = new URL(url)
        parsedUrl.searchParams.set('t', String(normalizedStartTime))
        return parsedUrl.toString()
    } catch {
        const separator = url.includes('?') ? '&' : '?'
        return `${url}${separator}t=${encodeURIComponent(
            String(normalizedStartTime),
        )}`
    }
}

export function appendTextFragment(
    url: string,
    selector: TextSelectorEntity | TextChunkSelectorEntity,
): string {
    const quote = selector.quote?.trim()
    if (!quote) {
        return url
    }

    const prefix = 'prefix' in selector ? selector.prefix?.trim() : undefined
    const suffix = 'suffix' in selector ? selector.suffix?.trim() : undefined

    let fragment = ':~:text='
    if (prefix) {
        fragment += `${encodeURIComponent(prefix)}-,`
    }
    fragment += encodeURIComponent(quote)
    if (suffix) {
        fragment += `,-${encodeURIComponent(suffix)}`
    }

    const [baseUrl, existingHash] = url.split('#')
    if (existingHash) {
        return `${baseUrl}#${existingHash}${fragment}`
    }

    return `${baseUrl}#${fragment}`
}

export function getImageContentEntityId(
    entity: ImageContentEntity & {
        contentEntityId?: string
    },
): string {
    return entity.contentEntityId ?? entity.id
}

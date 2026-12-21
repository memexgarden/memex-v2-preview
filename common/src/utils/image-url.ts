import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import {
    buildPdfImageIdentity,
    mapPdfImageSelectorContentIdDeterministicSync,
} from '@app/common/utils/pdf-image-identity'

export { buildPdfImageIdentity }

export interface ImageUrlParams {
    userId: string
    imageId: string
    profile?: ImageRenderProfileId
}

export interface PublicAssetUrlParams {
    path: string
    profile?: ImageRenderProfileId
    delivery?: 'media' | 'function'
}

export interface PdfImageSelectorUrlParams {
    pdfContentEntityId: string
    imageSelectorContentEntityId: string
    profile?: ImageRenderProfileId
}

export type ImageRenderResizeMode = 'cover' | 'contain' | 'fill'

export type ImageRenderTransform = {
    width?: number
    height?: number
    resize?: ImageRenderResizeMode
    quality?: number
    format?: 'origin'
}

export type ImageRenderProfileId =
    | 'original'
    | 'extension'
    | 'analysis'
    | 'thumbnail'

export const IMAGE_RENDER_PROFILES: Record<
    Exclude<ImageRenderProfileId, 'original'>,
    ImageRenderTransform
> = {
    extension: {
        width: 1600,
        height: 1600,
        resize: 'contain',
        quality: 80,
    },
    analysis: {
        width: 1024,
        height: 1024,
        resize: 'contain',
        quality: 70,
    },
    // Keep result previews within twice the widest card on high-DPI screens.
    thumbnail: {
        width: 960,
        height: 960,
        resize: 'contain',
        quality: 75,
    },
}

const normalizeBaseUrl = (url: string): string => url.trim().replace(/\/$/, '')
const normalizeAssetPath = (path: string): string =>
    path.trim().replace(/^\/+/, '')
const GLOBAL_IMAGE_ASSET_STORAGE_PREFIX = 'global'
const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PDF_IMAGE_REF_REGEX = /^\[ImageRef:(.+)\]$/i
const normalizePublicAssetPath = (path: string): string => {
    let normalizedPath = normalizeAssetPath(path)

    while (normalizedPath.startsWith('images/images/')) {
        normalizedPath = normalizedPath.slice('images/'.length)
    }

    return normalizedPath
}

function getPathRelativeToEndpoint(
    url: URL,
    endpointUrl: string,
): string | null {
    const endpoint = new URL(endpointUrl)
    const endpointPath = endpoint.pathname.replace(/\/+$/, '')
    const pathPrefix = `${endpointPath}/`
    if (
        url.origin !== endpoint.origin ||
        !url.pathname.startsWith(pathPrefix)
    ) {
        return null
    }

    return url.pathname.slice(pathPrefix.length)
}

export function getMemexPublicAssetPathFromUrl(
    url: URL,
    runtimeConfig: ImageUrlRuntimeConfig,
): string | null {
    const mediaPath = runtimeConfig.mediaBaseUrl
        ? getPathRelativeToEndpoint(url, runtimeConfig.mediaBaseUrl)
        : null
    if (mediaPath) {
        return normalizePublicAssetPath(mediaPath)
    }

    const functionPath = getPathRelativeToEndpoint(
        url,
        `${normalizeBaseUrl(runtimeConfig.publicImageFunctionBaseUrl)}/public-image`,
    )
    if (functionPath) {
        return normalizePublicAssetPath(functionPath)
    }

    const storagePath = getPathRelativeToEndpoint(
        url,
        `${normalizeBaseUrl(runtimeConfig.storageBaseUrl)}/object/public`,
    )
    return storagePath ? normalizePublicAssetPath(storagePath) : null
}

export function getImageRenderTransform(
    profile: ImageRenderProfileId = 'original',
): ImageRenderTransform | null {
    if (profile === 'original') {
        return null
    }

    return IMAGE_RENDER_PROFILES[profile]
}

function buildTransformQueryString(
    profile: ImageRenderProfileId = 'original',
): string {
    const transform = getImageRenderTransform(profile)
    if (!transform) {
        return ''
    }

    const searchParams = new URLSearchParams()

    if (transform.width != null) {
        searchParams.set('width', String(transform.width))
    }
    if (transform.height != null) {
        searchParams.set('height', String(transform.height))
    }
    if (transform.resize != null) {
        searchParams.set('resize', transform.resize)
    }
    if (transform.quality != null) {
        searchParams.set('quality', String(transform.quality))
    }
    if (transform.format != null) {
        searchParams.set('format', transform.format)
    }

    const serialized = searchParams.toString()
    return serialized.length > 0 ? `?${serialized}` : ''
}

export function getPublicAssetUrl(
    params: PublicAssetUrlParams,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    const normalizedPath = normalizePublicAssetPath(params.path)
    const shouldUsePublicImageFunction =
        params.delivery === 'function' || runtimeConfig.isEmulator

    if (shouldUsePublicImageFunction) {
        const functionsUrl = normalizeBaseUrl(
            runtimeConfig.publicImageFunctionBaseUrl,
        )
        return `${functionsUrl}/public-image/${normalizedPath}`
    }

    const transformQuery = buildTransformQueryString(
        params.profile ?? 'original',
    )
    const mediaBaseUrl = runtimeConfig.mediaBaseUrl
    if (!mediaBaseUrl) {
        throw new Error('Memex media endpoint is not configured')
    }
    return `${normalizeBaseUrl(mediaBaseUrl)}/${normalizedPath}${transformQuery}`
}

export function getDirectStorageAssetUrl(
    params: { path: string },
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    const normalizedPath = normalizeAssetPath(params.path)
    const storageUrl = normalizeBaseUrl(runtimeConfig.storageBaseUrl)

    return `${storageUrl}/object/public/${normalizedPath}`
}

export function getPublicImageUrl(
    params: ImageUrlParams,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    const { userId, imageId, profile } = params
    return getPublicAssetUrl(
        {
            path: `${userId}/${imageId}`,
            profile,
        },
        runtimeConfig,
    )
}

export function getGlobalImageAssetStoragePath(assetId: string): string {
    return `${GLOBAL_IMAGE_ASSET_STORAGE_PREFIX}/${assetId.trim()}`
}

export function getGlobalImageAssetPath(assetId: string): string {
    return `images/${getGlobalImageAssetStoragePath(assetId)}`
}

export function buildPdfImageSelectorContentId(params: {
    pdfContentEntityId: string
    pageNumber: number
    imageIndex: number
}): string {
    return mapPdfImageSelectorContentIdDeterministicSync(params)
}

export function resolvePdfImageSelectorContentIdFromSourceRef(params: {
    sourceRef: unknown
}): string | undefined {
    if (typeof params.sourceRef !== 'string') {
        return undefined
    }

    const trimmed = params.sourceRef.trim()
    if (!trimmed || trimmed === 'none') {
        return undefined
    }

    const imageRefValue = PDF_IMAGE_REF_REGEX.exec(trimmed)?.[1]?.trim()
    const candidate = imageRefValue ?? trimmed

    if (UUID_REGEX.test(candidate)) {
        return candidate
    }

    const legacyIdentityParts = /^([0-9a-f-]{36}):(\d+):(\d+)$/i.exec(candidate)
    if (legacyIdentityParts) {
        return mapPdfImageSelectorContentIdDeterministicSync({
            pdfContentEntityId: legacyIdentityParts[1],
            pageNumber: Number(legacyIdentityParts[2]),
            imageIndex: Number(legacyIdentityParts[3]),
        })
    }

    return undefined
}

export function getPdfImageSelectorStoragePath(
    params: Pick<
        PdfImageSelectorUrlParams,
        'pdfContentEntityId' | 'imageSelectorContentEntityId'
    >,
): string {
    return `${params.pdfContentEntityId}/images/${params.imageSelectorContentEntityId}`
}

export function getPdfImageSelectorAssetPath(
    params: Pick<
        PdfImageSelectorUrlParams,
        'pdfContentEntityId' | 'imageSelectorContentEntityId'
    >,
): string {
    return `pdf-assets/${getPdfImageSelectorStoragePath(params)}`
}

export function getPublicPdfImageSelectorImageUrl(
    params: PdfImageSelectorUrlParams,
    runtimeConfig: ImageUrlRuntimeConfig,
): string {
    return getPublicAssetUrl(
        {
            path: getPdfImageSelectorAssetPath(params),
            profile: params.profile,
        },
        runtimeConfig,
    )
}

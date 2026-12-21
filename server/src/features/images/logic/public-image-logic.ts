import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import { hashSecretToken } from '@app/common/utils/secret-token'
import type { ImageRenderTransform } from '~/utils/image-url'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE } from '../../../utils/sharing-access'
import { isCanonicalStorageObjectSegment } from '../utils/storage-object-path'

type StorageAsset = { bucket: string; path: string }
type ResolvedStorageAsset = StorageAsset & { ownerUserId: string | null }

const PUBLIC_IMAGE_TOKEN_PATH_PREFIX = 'image/'

// Roots of the `images` bucket that only hold deliberately public assets.
const PUBLIC_IMAGE_ROOTS = new Set([
    'avatars',
    'banners',
    'books',
    'content-images',
    'favicons',
    'global',
    'reddit-videos',
])

const INLINE_RESPONSE_MIME_TYPE =
    /^(?:image\/(?:avif|bmp|gif|jpeg|png|webp|x-icon|vnd\.microsoft\.icon)|(?:audio|video)\/[a-z0-9.+-]+)$/
const SVG_MIME_TYPE = 'image/svg+xml'
const FALLBACK_MIME_TYPE = 'application/octet-stream'
// Blocks script when a stored object is opened as a document on the app origin.
// `style-src` keeps inline-styled SVG rendering when loaded as an image.
const ASSET_CONTENT_SECURITY_POLICY =
    "default-src 'none'; style-src 'unsafe-inline'; sandbox"

function parseRequestParams(url: URL): { assetPath: string } | null {
    const parts = url.pathname.split('/').filter(Boolean)
    const publicImageIndex = parts.lastIndexOf('public-image')
    const encodedParts =
        publicImageIndex >= 0 ? parts.slice(publicImageIndex + 1) : parts

    if (!encodedParts.length) {
        return null
    }

    // Every decoded segment is validated before any public/private decision,
    // because a prefix check on a raw path can be walked out of with `..`.
    const assetParts: string[] = []
    for (const part of encodedParts) {
        let decodedPart: string
        try {
            decodedPart = decodeURIComponent(part)
        } catch {
            return null
        }
        if (!isCanonicalStorageObjectSegment(decodedPart)) {
            return null
        }
        assetParts.push(decodedPart)
    }

    return { assetPath: assetParts.join('/') }
}

function normalizeAssetPath(path: string): string {
    let normalizedPath = path.replace(/^\/+/, '')

    while (normalizedPath.startsWith('images/images/')) {
        normalizedPath = normalizedPath.slice('images/'.length)
    }

    return normalizedPath
}

function resolveStorageAsset(path: string): ResolvedStorageAsset | null {
    const normalizedPath = normalizeAssetPath(path)

    if (normalizedPath.startsWith('pdf-assets/')) {
        const pdfAssetPath = normalizedPath.slice('pdf-assets/'.length)
        const [pdfContentEntityId, directory, assetId, ...rest] =
            pdfAssetPath.split('/')
        return isUuidString(pdfContentEntityId) &&
            directory === 'images' &&
            assetId &&
            rest.length === 0
            ? { bucket: 'pdf-assets', path: pdfAssetPath, ownerUserId: null }
            : null
    }

    const objectPath = normalizedPath.startsWith('images/')
        ? normalizedPath
        : `images/${normalizedPath}`
    const [, firstSegment, secondSegment, ...rest] = objectPath.split('/')

    if (firstSegment && PUBLIC_IMAGE_ROOTS.has(firstSegment) && secondSegment) {
        return { bucket: 'images', path: objectPath, ownerUserId: null }
    }
    if (isUuidString(firstSegment) && secondSegment && rest.length === 0) {
        return { bucket: 'images', path: objectPath, ownerUserId: firstSegment }
    }

    return null
}

function getPublicImageToken(path: string): string | null {
    const normalizedPath = normalizeAssetPath(path)
    if (!normalizedPath.startsWith(PUBLIC_IMAGE_TOKEN_PATH_PREFIX)) {
        return null
    }

    const token = normalizedPath.slice(PUBLIC_IMAGE_TOKEN_PATH_PREFIX.length)
    return token.trim() || null
}

function isPublicImageTokenPath(path: string): boolean {
    const normalizedPath = normalizeAssetPath(path)
    return (
        normalizedPath === 'image' ||
        normalizedPath.startsWith(PUBLIC_IMAGE_TOKEN_PATH_PREFIX)
    )
}

async function resolvePublicImageStorageAsset(params: {
    deps: FunctionHandlerDeps
    publicToken: string
}): Promise<StorageAsset | null> {
    const sharedResource =
        await params.deps.storage.sharing.getSharedResourceByPublicTokenHash(
            await hashSecretToken(
                params.deps.services.crypto,
                params.publicToken,
            ),
        )

    if (
        !sharedResource ||
        sharedResource.resource_type !==
            DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE ||
        (sharedResource.access_mode !== 'public_link' &&
            sharedResource.access_mode !== 'public_link_contribute')
    ) {
        return null
    }

    const contentId = sharedResource.resource_id?.trim()
    const ownerUserId = sharedResource.owner_user_id?.trim()
    if (!contentId || !ownerUserId) {
        return null
    }

    const [entity] =
        await params.deps.storage.pageInteractions.getContentEntitiesByIds(
            [contentId],
            { user_id: ownerUserId },
        )

    if (!entity || entity.type !== 'image') {
        return null
    }

    return {
        bucket: 'images',
        path: `images/${ownerUserId}/${contentId}`,
    }
}

function parsePositiveInteger(value: string | null): number | undefined {
    if (!value) {
        return undefined
    }

    const parsed = Number.parseInt(value, 10)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

function parseTransform(url: URL): ImageRenderTransform | null {
    const width = parsePositiveInteger(url.searchParams.get('width'))
    const height = parsePositiveInteger(url.searchParams.get('height'))
    const resize = url.searchParams.get('resize')
    const quality = parsePositiveInteger(url.searchParams.get('quality'))
    const format = url.searchParams.get('format')

    const transform: ImageRenderTransform = {
        ...(width != null ? { width } : {}),
        ...(height != null ? { height } : {}),
        ...(resize === 'cover' || resize === 'contain' || resize === 'fill'
            ? { resize }
            : {}),
        ...(quality != null ? { quality } : {}),
        ...(format === 'origin' ? { format } : {}),
    }

    return Object.keys(transform).length > 0 ? transform : null
}

function buildAssetResponseHeaders(storedType: string): Headers {
    const mimeType = storedType.split(';')[0]?.trim().toLowerCase() ?? ''
    const isInline = INLINE_RESPONSE_MIME_TYPE.test(mimeType)
    const headers = new Headers({
        'Content-Security-Policy': ASSET_CONTENT_SECURITY_POLICY,
        'Content-Type':
            isInline || mimeType === SVG_MIME_TYPE
                ? mimeType
                : FALLBACK_MIME_TYPE,
        'X-Content-Type-Options': 'nosniff',
    })
    if (!isInline) {
        headers.set('Content-Disposition', 'attachment')
    }
    return headers
}

export class PublicImageLogic {
    constructor(private readonly deps: FunctionHandlerDeps) {}

    async execute(): Promise<Response> {
        const { request } = this.deps
        const url = new URL(request.url)

        const params = parseRequestParams(url)
        if (!params) {
            return new Response(null, { status: 400 })
        }

        const isPublicImageRequest = isPublicImageTokenPath(params.assetPath)
        const publicImageToken = getPublicImageToken(params.assetPath)
        if (isPublicImageRequest && !publicImageToken) {
            return new Response(null, { status: 400 })
        }

        const storageAsset: ResolvedStorageAsset | null =
            isPublicImageRequest && publicImageToken
                ? await resolvePublicImageStorageAsset({
                      deps: this.deps,
                      publicToken: publicImageToken,
                  }).then((asset) =>
                      asset ? { ...asset, ownerUserId: null } : null,
                  )
                : resolveStorageAsset(params.assetPath)
        if (
            !storageAsset ||
            (storageAsset.ownerUserId != null &&
                storageAsset.ownerUserId !== this.deps.userId)
        ) {
            return new Response(null, { status: 404 })
        }
        const transform = parseTransform(url)

        try {
            const blob = await this.deps.storage.images.downloadImageAsset({
                bucket: storageAsset.bucket,
                storagePath: storageAsset.path,
                transform: transform ?? undefined,
                throwOnError: true,
            })

            if (!blob) {
                return new Response(null, { status: 404 })
            }

            const headers = buildAssetResponseHeaders(blob.type)
            headers.set(
                'Cache-Control',
                isPublicImageRequest || storageAsset.ownerUserId != null
                    ? 'private, no-store'
                    : 'public, max-age=31536000, immutable',
            )

            if (request.method === 'HEAD') {
                return new Response(null, { status: 200, headers })
            }

            return new Response(blob, {
                status: 200,
                headers,
            })
        } catch (error) {
            this.deps.services.backendSentry.captureException(error, {
                context: 'public-image:download',
                extras: {
                    bucket: storageAsset.bucket,
                    path: storageAsset.path,
                },
            })
            return new Response(null, { status: 500 })
        }
    }
}

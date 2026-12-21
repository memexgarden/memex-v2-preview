import type {
    FacebookContentEntity,
    ImageMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { mapFacebookMediaAssetIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import { getGlobalImageAssetStoragePath } from '~/utils/image-url'
import { decodeUrl } from '@app/common/utils/url-encoding'
import { isTranscriptBodyRef } from '@app/common/features/content-bodies/utils'
import {
    buildFacebookReelExternalId,
    buildFacebookUrlFromIds,
    getFacebookHandleFromUrl,
    getFacebookPostTokenFromUrl,
    getFacebookVideoIdFromUrl,
    isUnsupportedFacebookStoryUrl,
} from '@app/common/utils/url-utils/facebook-url'
import type { WrapperDeps } from '@shared/wrapper.ts'

type FacebookApiObject = Record<string, unknown>

export const FACEBOOK_STORY_UNSUPPORTED_ERROR =
    'Facebook Stories are not supported at this point'

export const getFacebookAvatarAssetPath = (authorId: string): string =>
    `avatars/facebook/${authorId}`

export const getFacebookMediaAssetPath = (assetId: string): string =>
    getGlobalImageAssetStoragePath(assetId)

export function getFacebookTranscriptSourceUrl(
    video: Pick<VideoMediaEntry, 'audio_url' | 'original_url'>,
): string | undefined {
    return video.audio_url?.trim() || video.original_url?.trim() || undefined
}

const asObject = (value: unknown): FacebookApiObject | null =>
    value && typeof value === 'object' && !Array.isArray(value)
        ? (value as FacebookApiObject)
        : null

const asString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined

const asIdString = (value: unknown): string | undefined => {
    if (typeof value === 'string' && value.trim().length > 0) {
        return value.trim()
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value)
    }
    return undefined
}

const asNumber = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined

function normalizeTimestamp(value: unknown): number | undefined {
    const numeric = asNumber(value)
    if (numeric == null) {
        return undefined
    }
    return numeric < 1_000_000_000_000 ? numeric * 1000 : numeric
}

function normalizeMediaContentType(value: unknown): string | undefined {
    const raw = asString(value)
    return raw?.split(';')[0]?.trim().toLowerCase()
}

function normalizeHandle(value: string | undefined): string | undefined {
    if (!value) {
        return undefined
    }
    return value.replace(/^@+/, '').trim() || undefined
}

function normalizeRemoteAssetUrl(value: unknown): string | undefined {
    const url = asString(value)
    if (!url) {
        return undefined
    }
    return url.startsWith('//') ? `https:${url}` : url
}

function buildCanonicalExternalId(params: {
    postId: string
    sourceVideoId?: string
}): string {
    return params.sourceVideoId
        ? buildFacebookReelExternalId(params.sourceVideoId)
        : params.postId
}

function getFacebookAuthorId(params: {
    author: FacebookApiObject | null
    postId: string
    postUrlToken?: string
    videoId?: string
}): string {
    const authorId = asIdString(params.author?.id)
    if (!authorId) {
        throw new Error('Facebook API response missing author.id')
    }
    if (
        authorId === params.postId ||
        authorId === params.postUrlToken ||
        authorId === params.videoId
    ) {
        throw new Error(
            'Facebook API response author.id resolved to a post/video token',
        )
    }
    return authorId
}

function hasFacebookVideoContent(result: FacebookApiObject): boolean {
    return (
        asString(result.video_id) != null ||
        normalizeRemoteAssetUrl(result.thumbnail_uri) != null ||
        normalizeRemoteAssetUrl(result.video_thumbnail) != null ||
        getFacebookVideoRepresentations(result).length > 0
    )
}

function getFacebookText(result: FacebookApiObject): string {
    const candidateFields = hasFacebookVideoContent(result)
        ? [
              result.description_rich,
              result.description,
              result.message_rich,
              result.message,
              result.caption,
              result.text,
          ]
        : [
              result.message_rich,
              result.message,
              result.description_rich,
              result.description,
              result.caption,
              result.text,
          ]

    for (const candidate of candidateFields) {
        const text = asString(candidate)
        if (text) {
            return text
        }
    }

    return ''
}

function normalizeSourceUrl(value: string): string {
    if (value.startsWith('http://') || value.startsWith('https://')) {
        return value
    }
    return `https://${value.replace(/^\/+/, '')}`
}

export function resolveFacebookSourceUrl(
    entity: Partial<FacebookContentEntity> & { url?: string },
): string {
    const directUrl = asString(entity.url)
    if (directUrl) {
        return directUrl
    }

    const externalId = asString(entity.external_id)
    if (externalId && !externalId.startsWith('facebook:')) {
        const decoded = decodeUrl(externalId)
        if (decoded.includes('facebook.com')) {
            return normalizeSourceUrl(decoded)
        }
    }

    const fallbackUrl = buildFacebookUrlFromIds({
        postId: entity.post_id ?? '',
        postUrlToken: entity.post_url_token,
        videoId: entity.video_id,
        authorHandle: entity.author_handle,
        authorId: entity.author_id,
    })
    if (fallbackUrl) {
        return fallbackUrl
    }

    throw new Error('Facebook source URL is required')
}

export async function uploadRemoteAsset(params: {
    deps: WrapperDeps
    sourceUrl: string
    assetPath: string
}): Promise<{ bytes: Uint8Array; contentType: string }> {
    const asset = await params.deps.services.facebook.fetchRemoteAsset(
        params.sourceUrl,
    )
    await params.deps.storage.facebook.uploadImageAsset({
        assetPath: params.assetPath,
        bytes: asset.bytes,
        contentType: asset.contentType,
    })

    return asset
}

function getImageSourceUrls(result: FacebookApiObject): string[] {
    const urls: string[] = []

    const directImageObject = asObject(result.image)
    const directImage =
        normalizeRemoteAssetUrl(result.image) ||
        normalizeRemoteAssetUrl(directImageObject?.uri) ||
        normalizeRemoteAssetUrl(directImageObject?.image_file_uri)
    if (directImage) {
        urls.push(directImage)
    }

    const albumPreview = Array.isArray(result.album_preview)
        ? result.album_preview
        : []
    for (const item of albumPreview) {
        const previewItem = asObject(item)
        if (!previewItem) {
            continue
        }
        const itemType = asString(previewItem.type)
        if (itemType && itemType !== 'photo') {
            continue
        }
        const imageUrl = normalizeRemoteAssetUrl(previewItem.image_file_uri)
        if (imageUrl) {
            urls.push(imageUrl)
        }
    }

    return [...new Set(urls)]
}

function getFacebookVideoRepresentations(result: FacebookApiObject): unknown[] {
    if (Array.isArray(result.video_representations)) {
        return result.video_representations
    }
    if (
        Array.isArray(
            (
                result as FacebookApiObject & {
                    video_representiations?: unknown[]
                }
            ).video_representiations,
        )
    ) {
        return (
            result as FacebookApiObject & { video_representiations: unknown[] }
        ).video_representiations
    }
    const nestedRepresentations = asObject(result.representations)
    if (Array.isArray(nestedRepresentations?.representations)) {
        return nestedRepresentations.representations
    }
    return []
}

function getVideoPayloads(result: FacebookApiObject): Array<{
    thumbnailUrl: string
    audioUrl?: string
}> {
    const thumbnailUrl =
        normalizeRemoteAssetUrl(result.thumbnail_uri) ||
        normalizeRemoteAssetUrl(result.video_thumbnail)

    const mediaRepresentations = getFacebookVideoRepresentations(result)
    const audioRepresentations = mediaRepresentations
        .map((item) => asObject(item))
        .filter((item): item is FacebookApiObject => item != null)
        .filter(
            (item) => normalizeMediaContentType(item.mime_type) === 'audio/mp4',
        )
        .sort(
            (a, b) =>
                (asNumber(a.bandwidth) ?? 0) - (asNumber(b.bandwidth) ?? 0),
        )

    const audioUrl = normalizeRemoteAssetUrl(audioRepresentations[0]?.base_url)
    if (!thumbnailUrl) {
        return []
    }

    return [{ thumbnailUrl, audioUrl }]
}

async function buildFacebookMedia(params: {
    deps: WrapperDeps
    postId: string
    result: FacebookApiObject
}): Promise<FacebookContentEntity['media']> {
    const media: FacebookContentEntity['media'] = []

    const imageUrls = getImageSourceUrls(params.result)
    for (const [index, imageUrl] of imageUrls.entries()) {
        try {
            const assetId = await mapFacebookMediaAssetIdDeterministic({
                postId: params.postId,
                type: 'image',
                index,
            })
            media.push({
                type: 'image',
                asset_id: assetId,
                original_url: imageUrl,
                description: '',
            } satisfies ImageMediaEntry)
        } catch (error) {
            params.deps.services.logger.error(
                'Failed to upload Facebook image asset',
                { error },
            )
        }
    }

    const videoPayloads = getVideoPayloads(params.result)
    for (const [index, video] of videoPayloads.entries()) {
        try {
            const assetId = await mapFacebookMediaAssetIdDeterministic({
                postId: params.postId,
                type: 'video',
                index,
            })
            media.push({
                type: 'video',
                original_url: video.audioUrl,
                audio_url: video.audioUrl,
                thumbnail: {
                    type: 'image',
                    asset_id: assetId,
                    original_url: video.thumbnailUrl,
                    description: '',
                },
            } satisfies VideoMediaEntry)
        } catch (error) {
            params.deps.services.logger.error(
                'Failed to map Facebook video asset ID',
                { error },
            )
        }
    }

    return media
}

function getFacebookMediaMergeKey(
    item: FacebookContentEntity['media'][number],
    index: number,
): string {
    if (item.type === 'image') {
        return item.asset_id || item.original_url || `image-${index}`
    }

    return (
        item.thumbnail?.asset_id ||
        item.thumbnail?.original_url ||
        getFacebookTranscriptSourceUrl(item) ||
        `video-${index}`
    )
}

export function mergeFacebookEntityForSave(params: {
    existingEntity: FacebookContentEntity | null
    incomingEntity: FacebookContentEntity
}): FacebookContentEntity {
    const { existingEntity, incomingEntity } = params
    if (!existingEntity) {
        return incomingEntity
    }

    const existingMedia = existingEntity.media ?? []
    const existingMediaByKey = new Map(
        existingMedia.map((item, index) => [
            getFacebookMediaMergeKey(item, index),
            item,
        ]),
    )
    const usedMediaKeys = new Set<string>()
    const mergedMedia =
        incomingEntity.media.length > 0
            ? incomingEntity.media.map((item, index) => {
                  const itemKey = getFacebookMediaMergeKey(item, index)
                  usedMediaKeys.add(itemKey)
                  const existingItem = existingMediaByKey.get(itemKey)
                  if (!existingItem) {
                      return item
                  }

                  if (item.type === 'image' && existingItem.type === 'image') {
                      return {
                          ...item,
                          description:
                              item.description?.trim() ||
                              existingItem.description ||
                              '',
                      }
                  }

                  if (item.type === 'video' && existingItem.type === 'video') {
                      return {
                          ...item,
                          original_url:
                              item.original_url ?? existingItem.original_url,
                          audio_url:
                              item.audio_url ??
                              existingItem.audio_url ??
                              item.original_url ??
                              existingItem.original_url,
                          thumbnail:
                              item.thumbnail != null ||
                              existingItem.thumbnail != null
                                  ? {
                                        ...(existingItem.thumbnail ?? {
                                            type: 'image' as const,
                                            asset_id: '',
                                        }),
                                        ...(item.thumbnail ?? {}),
                                        asset_id:
                                            item.thumbnail?.asset_id ??
                                            existingItem.thumbnail?.asset_id ??
                                            '',
                                        original_url:
                                            item.thumbnail?.original_url ??
                                            existingItem.thumbnail
                                                ?.original_url,
                                        description:
                                            item.thumbnail?.description?.trim() ||
                                            existingItem.thumbnail
                                                ?.description ||
                                            '',
                                    }
                                  : undefined,
                          transcript:
                              item.transcript ?? existingItem.transcript,
                          transcript_ref:
                              item.transcript_ref ??
                              existingItem.transcript_ref,
                      }
                  }

                  return item
              })
            : existingMedia

    if (incomingEntity.media.length > 0) {
        for (const [index, item] of existingMedia.entries()) {
            const itemKey = getFacebookMediaMergeKey(item, index)
            if (!usedMediaKeys.has(itemKey)) {
                mergedMedia.push(item)
            }
        }
    }

    return {
        ...incomingEntity,
        author_handle:
            incomingEntity.author_handle ?? existingEntity.author_handle,
        post_url_token:
            incomingEntity.post_url_token ?? existingEntity.post_url_token,
        published_at:
            incomingEntity.published_at ?? existingEntity.published_at,
        media: mergedMedia,
    }
}

export function hasMissingFacebookMediaDescriptions(
    media?: FacebookContentEntity['media'],
): boolean {
    return (
        media?.some(
            (item) =>
                (item.type === 'image' &&
                    !(item.description?.trim().length ?? 0)) ||
                (item.type === 'video' &&
                    !!item.thumbnail &&
                    !(item.thumbnail.description?.trim().length ?? 0)),
        ) ?? false
    )
}

export function hasMissingFacebookVideoTranscripts(
    media?: FacebookContentEntity['media'],
): boolean {
    return (
        media?.some(
            (item) =>
                item.type === 'video' &&
                !!getFacebookTranscriptSourceUrl(item) &&
                Object.keys(item.transcript ?? {}).length === 0 &&
                !isTranscriptBodyRef(item.transcript_ref),
        ) ?? false
    )
}

export async function getFacebookPostData(params: {
    deps: WrapperDeps
    sourceUrl: string
}): Promise<FacebookContentEntity> {
    if (isUnsupportedFacebookStoryUrl(params.sourceUrl)) {
        throw new Error(FACEBOOK_STORY_UNSUPPORTED_ERROR)
    }

    const payload = await params.deps.services.facebook.fetchPost(
        params.sourceUrl,
    )
    const result = asObject(asObject(payload)?.results)
    if (!result) {
        throw new Error('Facebook API response missing results payload')
    }

    const postId = asString(result.post_id)
    if (!postId) {
        throw new Error('Facebook API response missing post_id')
    }

    const sourceVideoId = getFacebookVideoIdFromUrl(params.sourceUrl)
    const videoId = asString(result.video_id) ?? sourceVideoId
    const author = asObject(result.author)
    const postUrlToken =
        getFacebookPostTokenFromUrl(params.sourceUrl) ??
        getFacebookPostTokenFromUrl(asString(result.url) ?? '')
    const authorId = getFacebookAuthorId({
        author,
        postId,
        postUrlToken,
        videoId,
    })

    const authorAvatarUrl = normalizeRemoteAssetUrl(author?.profile_picture_url)

    const authorHandle =
        normalizeHandle(
            getFacebookHandleFromUrl(asString(result.url) ?? '') ??
                getFacebookHandleFromUrl(params.sourceUrl),
        ) ?? undefined
    const media = await buildFacebookMedia({
        deps: params.deps,
        postId,
        result,
    })
    const now = Date.now()
    const canonicalExternalId = buildCanonicalExternalId({
        postId,
        sourceVideoId: videoId,
    })

    return {
        id: canonicalExternalId,
        type: 'facebook',
        external_id: canonicalExternalId,
        post_id: postId,
        ...(postUrlToken ? { post_url_token: postUrlToken } : {}),
        ...(videoId ? { video_id: videoId } : {}),
        text: getFacebookText(result),
        author_name: asString(author?.name) ?? 'Facebook author',
        ...(authorHandle ? { author_handle: authorHandle } : {}),
        author_id: authorId,
        ...(authorAvatarUrl
            ? { author_profile_picture_url: authorAvatarUrl }
            : {}),
        published_at: normalizeTimestamp(result.timestamp),
        media,
        created_at: now,
        updated_at: now,
    }
}

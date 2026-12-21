import type {
    ContentEntity,
    ChatGPTContentEntity,
    ClaudeContentEntity,
    FacebookContentEntity,
    InstagramContentEntity,
    InstagramProfileContentEntity,
    RumbleChannelContentEntity,
    RumbleContentEntity,
    PageEntity,
    PdfContentEntity,
    YoutubeChannelContentEntity,
    TiktokContentEntity,
    TweetContentEntity,
    TwitterProfileContentEntity,
    RedditContentEntity,
    SubstackPostEntity,
    SubstackPublicationContentEntity,
    SubredditContentEntity,
    LinkedInContentEntity,
    LinkedInProfileContentEntity,
    LinkedInCompanyContentEntity,
    AnnotationEntity,
    TranscribedMediaContentEntity,
    ImageContentEntity,
    SelectorEntity,
    TextChunkSelectorEntity,
    TextSelectorEntity,
} from './types'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import {
    extractYoutubeChannelIdentifierFromUrl,
    extractYoutubeChannelIdFromUrl,
    extractYoutubeIdFromUrl,
} from '@app/common/utils/url-utils/youtube-url'
import {
    parseRedditUrl,
    parseSubredditUrl,
} from '@app/common/utils/url-utils/reddit-url'
import {
    getTweetIdFromUrl,
    getTwitterProfileIdFromUrl,
} from '@app/common/utils/url-utils/twitter-url'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import { encodeUrl } from '@app/common/utils/url-encoding'
import {
    findAnnotationTargetReferenceId,
    getAnnotationReferenceContentIds,
} from '@app/common/utils/reference-content-ids'
import { getTikTokVideoIdFromUrl } from '@app/common/utils/url-utils/tiktok-url'
import {
    buildRumbleChannelUrl,
    getRumbleChannelExternalIdFromUrl,
    getRumbleVideoExternalIdFromUrl,
} from '@app/common/utils/url-utils/rumble-url'
import {
    getInstagramPostShortcodeFromUrl,
    getInstagramProfileHandleFromUrl,
} from '@app/common/utils/url-utils/instagram-url'
import {
    buildFacebookReelExternalId,
    buildFacebookUrlFromIds,
    getFacebookVideoIdFromUrl,
} from '@app/common/utils/url-utils/facebook-url'
import {
    appendTextFragment,
    appendTimeQueryParam,
    getImageContentEntityId,
    getKindleReaderUrl,
    getPdfImageSelectorUrl,
} from './utils/content-entity-url-helpers'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import { detectContentType } from '@app/common/utils/url-utils/detect-content-type'
import {
    getCanonicalLinkedInCompanyUrl,
    getLinkedInPostIdFromUrl,
    getLinkedInProfileIdFromUrl,
    LINKEDIN_ORIGIN,
    parseLinkedInPostUrl,
} from '@app/common/utils/url-utils/linkedin-url'

export { detectContentType } from '@app/common/utils/url-utils/detect-content-type'
export {
    getLinkedInPostIdFromUrl,
    getLinkedInProfileIdFromUrl,
    getLinkedInCompanyIdFromUrl,
    getCanonicalLinkedInCompanyUrl,
    getAbsoluteLinkedInPostUrlFromRelativeUrl,
} from '@app/common/utils/url-utils/linkedin-url'

export function getSelectorEntitiesFromContentEntities(
    contentEntities: Record<string, ContentEntity>,
): Record<string, SelectorEntity> {
    const result: Record<string, SelectorEntity> = {}
    for (const [id, entity] of Object.entries(contentEntities)) {
        if (entity.type === 'selector') {
            result[id] = entity as SelectorEntity
        }
    }
    return result
}

export interface GetContentEntityUrlOptions {
    userId?: string
    getPublicImageUrl?: (
        params: { userId: string; imageId: string },
        runtimeConfig: ImageUrlRuntimeConfig,
    ) => string
    getParentEntity?: (id: string) => ContentEntity | undefined
    getRelatedContentIds?: (id: string) => string[] | undefined
}

export function getClaudeChatThreadIdFromUrl(url: string): string | undefined {
    try {
        const parsedUrl = new URL(url)
        const hostname = parsedUrl.hostname.toLowerCase()
        if (hostname !== 'claude.ai' && !hostname.endsWith('.claude.ai')) {
            return undefined
        }

        const [chatPath, threadId] = parsedUrl.pathname
            .split('/')
            .filter(Boolean)
        if (chatPath !== 'chat' || !threadId?.trim()) {
            return undefined
        }

        return decodeURIComponent(threadId).trim()
    } catch {
        return undefined
    }
}

export function resolveReferenceRootEntity(
    entity: ContentEntity,
    options: GetContentEntityUrlOptions,
    visitedIds: Set<string>,
): ContentEntity | undefined {
    if (visitedIds.has(entity.id)) {
        return undefined
    }
    visitedIds.add(entity.id)

    if (entity.type === 'selector') {
        const selectorEntity = entity as SelectorEntity
        const targetEntity =
            selectorEntity.target_entity ??
            options.getParentEntity?.(selectorEntity.target_id)

        if (!targetEntity) {
            return undefined
        }

        return (
            resolveReferenceRootEntity(targetEntity, options, visitedIds) ??
            targetEntity
        )
    }

    if (entity.type === 'annotation') {
        const annotationEntity = entity as AnnotationEntity
        const referenceContentIds = getAnnotationReferenceContentIds({
            annotationContent: annotationEntity.content,
            relatedContentIds: options.getRelatedContentIds?.(
                annotationEntity.id,
            ),
        })
        const rootReferenceId =
            findAnnotationTargetReferenceId({
                annotationContent: annotationEntity.content,
                referenceContentIds,
            }) ?? referenceContentIds[0]

        if (!rootReferenceId) {
            return undefined
        }

        const rootReferenceEntity = options.getParentEntity?.(rootReferenceId)
        if (!rootReferenceEntity) {
            return undefined
        }

        return (
            resolveReferenceRootEntity(
                rootReferenceEntity,
                options,
                visitedIds,
            ) ?? rootReferenceEntity
        )
    }

    return entity
}

export function getContentIdForUrl(url: string): string {
    const redditUrlData = parseRedditUrl(url)
    if (redditUrlData) {
        return `reddit:${redditUrlData.subreddit}:${redditUrlData.postId}`
    }
    const subredditUrlData = parseSubredditUrl(url)
    if (subredditUrlData) {
        return `subreddit:${subredditUrlData.subreddit.toLowerCase()}`
    }

    const contentType = detectContentType(url)
    if (contentType === 'twitter') {
        const id = getTweetIdFromUrl(url)
        if (id) return id
    }
    if (contentType === 'twitterProfile') {
        const handle = getTwitterProfileIdFromUrl(url)
        const normalizedHandle = normalizeTwitterHandle(handle)
        if (normalizedHandle) return normalizedHandle
    }
    if (contentType === 'youtube') {
        const id = extractYoutubeIdFromUrl(url)
        if (id) return id
    }
    if (contentType === 'youtubeShorts') {
        const id = extractYoutubeIdFromUrl(url)
        if (id) return id
    }
    if (contentType === 'youtubeChannel') {
        const channelIdentifier = extractYoutubeChannelIdentifierFromUrl(url)
        if (channelIdentifier) return channelIdentifier
    }
    if (contentType === 'tiktok') {
        const id = getTikTokVideoIdFromUrl(url)
        if (id) return id
    }
    if (contentType === 'rumble') {
        const id = getRumbleVideoExternalIdFromUrl(url)
        if (id) return id
    }
    if (contentType === 'rumbleChannel') {
        const channelId = getRumbleChannelExternalIdFromUrl(url)
        if (channelId) return channelId
    }
    if (contentType === 'instagram') {
        const shortcode = getInstagramPostShortcodeFromUrl(url)
        if (shortcode) return shortcode
    }
    if (contentType === 'instagramProfile') {
        const handle = getInstagramProfileHandleFromUrl(url)
        if (handle) return handle
    }
    if (contentType === 'linkedin') {
        const id = getLinkedInPostIdFromUrl(url)
        if (id) return `linkedIn:${url.trim()}`
    }
    if (contentType === 'linkedinProfile') {
        const profileId = getLinkedInProfileIdFromUrl(url)
        if (profileId) return `${LINKEDIN_ORIGIN}/in/${profileId}`
    }
    if (contentType === 'linkedinCompany') {
        const canonicalUrl = getCanonicalLinkedInCompanyUrl(url)
        if (canonicalUrl) return canonicalUrl
    }
    if (contentType === 'claude') {
        const threadId = getClaudeChatThreadIdFromUrl(url)
        if (threadId) return `claude:chat:${threadId}`
    }
    if (contentType === 'facebook') {
        const videoId = getFacebookVideoIdFromUrl(url)
        if (videoId) return buildFacebookReelExternalId(videoId)
    }
    return encodeUrl(normalizeUrl(url))
}

export function getContentEntityUrl(
    entity: ContentEntity,
    runtimeConfig: ImageUrlRuntimeConfig,
    options: GetContentEntityUrlOptions = {},
): string | undefined {
    return getContentEntityUrlInternal(
        entity,
        runtimeConfig,
        options,
        new Set(),
    )
}

function getContentEntityUrlInternal(
    entity: ContentEntity,
    runtimeConfig: ImageUrlRuntimeConfig,
    options: GetContentEntityUrlOptions,
    visitedIds: Set<string>,
): string | undefined {
    if (visitedIds.has(entity.id)) {
        return undefined
    }
    visitedIds.add(entity.id)

    const externalOrLibraryId = entity.external_id ?? entity.id

    switch (entity.type) {
        case 'web':
        case 'substack':
        case 'chatgpt':
        case 'claude':
            return (
                entity as
                    | PageEntity
                    | SubstackPostEntity
                    | ChatGPTContentEntity
                    | ClaudeContentEntity
            ).url
        case 'pdf':
            return (entity as PageEntity | PdfContentEntity).url
        case 'book':
        case 'audiobook': {
            const bookEntity = entity as Extract<
                ContentEntity,
                { type: 'book' | 'audiobook' }
            >
            return (
                getKindleReaderUrl(bookEntity) ||
                ('google_books' in bookEntity
                    ? bookEntity.google_books?.canonical_volume_link ||
                      bookEntity.google_books?.info_link
                    : undefined) ||
                bookEntity.kindle?.reader_url ||
                bookEntity.kindle?.notebook_url
            )
        }
        case 'youtube':
        case 'youtubeShorts':
            return `https://www.youtube.com/watch?v=${externalOrLibraryId}`
        case 'youtubeChannel': {
            const youtubeChannel = entity as YoutubeChannelContentEntity
            const channelId =
                youtubeChannel.external_id?.trim() ?? externalOrLibraryId
            if (youtubeChannel.url?.trim()) {
                return youtubeChannel.url
            }
            return channelId.startsWith('UC')
                ? `https://www.youtube.com/channel/${channelId}`
                : undefined
        }
        case 'substackPublication': {
            const publication = entity as SubstackPublicationContentEntity
            return (
                publication.site_url?.trim() ||
                publication.feed_url?.trim() ||
                undefined
            )
        }
        case 'tiktok': {
            const tiktokEntity = entity as TiktokContentEntity
            const videoId = tiktokEntity.external_id?.trim()
            if (!videoId) {
                return undefined
            }

            const authorHandle = tiktokEntity.author?.uniqueId?.trim()
            return authorHandle
                ? `https://www.tiktok.com/@${authorHandle}/video/${videoId}`
                : `https://www.tiktok.com/video/${videoId}`
        }
        case 'twitter': {
            const tweet = entity as TweetContentEntity
            const tweetExternalId = tweet.external_id ?? tweet.id
            const isProfile = tweetExternalId.startsWith('x:')
            const handle = tweet.author_handle || 'i'
            const url = isProfile
                ? `https://x.com/${handle}`
                : `https://x.com/${handle}/status/${tweetExternalId}`
            return url
        }
        case 'twitterProfile': {
            const profile = entity as TwitterProfileContentEntity
            return profile.url || `https://x.com/${profile.author_handle}`
        }
        case 'facebook': {
            const facebookEntity = entity as FacebookContentEntity
            return buildFacebookUrlFromIds({
                postId: facebookEntity.post_id,
                postUrlToken: facebookEntity.post_url_token,
                videoId: facebookEntity.video_id,
                authorHandle: facebookEntity.author_handle,
                authorId: facebookEntity.author_id,
            })
        }
        case 'instagram': {
            const instagramEntity = entity as InstagramContentEntity
            if (instagramEntity.url?.trim()) {
                return instagramEntity.url
            }
            const shortcode =
                instagramEntity.shortcode?.trim() ??
                instagramEntity.external_id?.trim() ??
                externalOrLibraryId
            const path =
                instagramEntity.instagram_kind === 'reel' ? 'reel' : 'p'
            return shortcode
                ? `https://www.instagram.com/${path}/${shortcode}/`
                : undefined
        }
        case 'rumble': {
            const rumbleEntity = entity as RumbleContentEntity
            return rumbleEntity.url?.trim() || undefined
        }
        case 'rumbleChannel': {
            const channel = entity as RumbleChannelContentEntity
            return (
                channel.url?.trim() ||
                (channel.channel_path
                    ? buildRumbleChannelUrl(channel.channel_path)
                    : undefined)
            )
        }
        case 'instagramProfile': {
            const profile = entity as InstagramProfileContentEntity
            if (profile.url?.trim()) {
                return profile.url
            }
            return profile.author_handle
                ? `https://www.instagram.com/${profile.author_handle}/`
                : undefined
        }
        case 'linkedin': {
            const linkedInEntity = entity as LinkedInContentEntity
            if (linkedInEntity.url?.trim()) {
                return linkedInEntity.url
            }
            const postId = externalOrLibraryId.replace('linkedIn:', '')
            return (
                parseLinkedInPostUrl(postId)?.href ??
                `${LINKEDIN_ORIGIN}/feed/update/${postId}/`
            )
        }
        case 'linkedinProfile': {
            const profile = entity as LinkedInProfileContentEntity
            return profile.url
        }
        case 'linkedinCompany': {
            const company = entity as LinkedInCompanyContentEntity
            return (
                getCanonicalLinkedInCompanyUrl(company.canonical_url) ??
                getCanonicalLinkedInCompanyUrl(company.url) ??
                getCanonicalLinkedInCompanyUrl(externalOrLibraryId)
            )
        }
        case 'reddit': {
            const redditEntity = entity as RedditContentEntity
            if (redditEntity.permalink) {
                return redditEntity.permalink.startsWith('http')
                    ? redditEntity.permalink
                    : `https://www.reddit.com${redditEntity.permalink}`
            }
            const parts = externalOrLibraryId.split(':')
            if (parts.length === 3) {
                return `https://www.reddit.com/r/${parts[1]}/comments/${parts[2]}`
            }
            return undefined
        }
        case 'subreddit': {
            const subredditEntity = entity as SubredditContentEntity
            if (subredditEntity.url?.trim()) {
                return subredditEntity.url
            }
            const subredditName =
                subredditEntity.subreddit_name?.trim() ??
                externalOrLibraryId.replace(/^subreddit:/, '').trim()
            return subredditName
                ? `https://www.reddit.com/r/${subredditName}`
                : undefined
        }
        case 'image': {
            const imageEntity = entity as ImageContentEntity & {
                contentEntityId?: string
            }
            if (imageEntity.original_url) {
                return imageEntity.original_url
            }
            if (options.userId && options.getPublicImageUrl) {
                return options.getPublicImageUrl(
                    {
                        userId: options.userId,
                        imageId: getImageContentEntityId(imageEntity),
                    },
                    runtimeConfig,
                )
            }
            return undefined
        }
        case 'selector': {
            const selector = entity as SelectorEntity
            const targetEntity =
                selector.target_entity ??
                options.getParentEntity?.(selector.target_id)
            return getPdfImageSelectorUrl(selector, runtimeConfig, targetEntity)
        }
        case 'transcribedMedia':
            return (entity as TranscribedMediaContentEntity).metadata.page_url
        case 'annotation': {
            const annotation = entity as AnnotationEntity
            const annotationReferenceIds = getAnnotationReferenceContentIds({
                annotationContent: annotation.content,
                relatedContentIds: options.getRelatedContentIds?.(
                    annotation.id,
                ),
            })
            const parent_id =
                findAnnotationTargetReferenceId({
                    annotationContent: annotation.content,
                    referenceContentIds: annotationReferenceIds,
                }) ?? annotationReferenceIds[0]
            if (parent_id && options.getParentEntity) {
                const parentEntity = options.getParentEntity(parent_id)
                if (parentEntity) {
                    return getContentEntityUrlInternal(
                        parentEntity,
                        runtimeConfig,
                        options,
                        visitedIds,
                    )
                }
            }
            return undefined
        }
        default:
            return undefined
    }
}

export function getReferencedContentEntityUrl(
    entity: ContentEntity,
    runtimeConfig: ImageUrlRuntimeConfig,
    options: GetContentEntityUrlOptions = {},
): string | undefined {
    if (entity.type === 'annotation') {
        const rootEntity = resolveReferenceRootEntity(
            entity,
            options,
            new Set(),
        )
        return rootEntity
            ? getContentEntityUrl(rootEntity, runtimeConfig, options)
            : undefined
    }

    if (entity.type !== 'selector') {
        return getContentEntityUrl(entity, runtimeConfig, options)
    }

    const selectorEntity = entity as SelectorEntity
    const targetEntity =
        selectorEntity.target_entity ??
        options.getParentEntity?.(selectorEntity.target_id)

    const imageSelectorUrl = getPdfImageSelectorUrl(
        selectorEntity,
        runtimeConfig,
        targetEntity,
    )
    if (imageSelectorUrl) {
        return imageSelectorUrl
    }

    if (!targetEntity) {
        return undefined
    }

    const rootTargetEntity =
        resolveReferenceRootEntity(targetEntity, options, new Set()) ??
        targetEntity
    let resolvedUrl = getContentEntityUrl(
        rootTargetEntity,
        runtimeConfig,
        options,
    )

    if (!resolvedUrl) {
        return undefined
    }

    if (
        'start_time' in selectorEntity &&
        typeof selectorEntity.start_time === 'number'
    ) {
        resolvedUrl = appendTimeQueryParam(
            resolvedUrl,
            selectorEntity.start_time,
        )
    }

    if (
        selectorEntity.selector_type === 'text_selector' ||
        selectorEntity.selector_type === 'text_chunk'
    ) {
        if (
            rootTargetEntity.type === 'youtube' ||
            rootTargetEntity.type === 'youtubeShorts'
        ) {
            return resolvedUrl
        }

        return appendTextFragment(
            resolvedUrl,
            selectorEntity as TextSelectorEntity | TextChunkSelectorEntity,
        )
    }

    return resolvedUrl
}

export function addContentEntityUrls<T extends ContentEntity>(
    entities: T[],
    runtimeConfig: ImageUrlRuntimeConfig,
    options: GetContentEntityUrlOptions = {},
): T[] {
    if (entities.length === 0) {
        return entities
    }

    const entityById = new Map<string, ContentEntity>()
    for (const entity of entities) {
        entityById.set(entity.id, entity)
    }

    const resolveParentEntity = (id: string): ContentEntity | undefined =>
        options.getParentEntity?.(id) ?? entityById.get(id)

    return entities.map((entity) => {
        const url = getContentEntityUrl(entity, runtimeConfig, {
            ...options,
            getParentEntity: resolveParentEntity,
        })

        if (!url) {
            return entity
        }

        return {
            ...entity,
            url,
        }
    })
}

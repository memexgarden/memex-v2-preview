import '../result-card-content.css'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type ReactNode } from 'react'
import type { LogicStateStore } from '@/features/core/logic/use-logic-state'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import {
    ChatThreadEntity,
    ContentEntity,
    ImageContentEntity,
    PageEntity,
    SocialPostMediaEntry,
    SubstackPostEntity,
    TweetMediaEntry,
    VideoMediaEntry,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { getAnonymousUserColor } from '@/features/ui-theme/user-colors'
import { extractMemexReferenceIdsFromJSONContent } from '@app/common/features/annotations/util/reference-content-ids'
import {
    getChatMessageEditorContent,
    getChatMessageMemexMetadata,
} from '@app/common/features/ai-chat/utils/chat-thread-messages'
import Icon from '@/features/icons/icon'
import { IconSource } from '@/features/icons/types'
import { SPECIAL_TAG_TYPE_TO_NAME } from '@app/common/features/page-interactions/constants'
import { TweetContentEntity } from '@app/common/features/page-interactions/types'
import { detectContentType } from '@/utils/page-interactions'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import { type ShortcutActionId } from '@app/common/features/users/types'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { getVideoMediaDurationSeconds } from '../../content-types/video-duration'
import { decodeHTML } from '@app/common/utils/html-utils'
import { getGlobalImageAssetPath, getPublicAssetUrl } from '@/utils/image-url'
import { createContext } from 'react'
import { buildLoadedContentEntityCacheEntries } from '@/ui-scripts/content-entity-cache'
import {
    extractSnippetsFromChunkMatches,
    FAVICON_IMAGE_CACHE_TTL_MS,
    getFaviconCandidateSources,
} from '../../../utils'
import { SearchResultEntity, SearchSnippet } from '../../search-container/logic'
import { SHRUNK_TEXT_LINES_WITH_MEDIA } from '../constants'
import { resolveEntityFromCache } from '../logic'
import { HighlightedText } from '../utils.tsx'
import { CachedImage } from '../../content-types/image'
import { VideoPlayIndicator } from '../../content-types/video-thumbnail-preview'
import { isCollectionReferenceId } from './annotation-reference-helpers'
import {
    BookmarkIcon,
    FileTextIcon,
    GlobeIcon,
    HeartIcon,
    PenIcon,
    Repeat2Icon,
    UsersIcon,
} from '@/features/icons'

export {
    getAnnotationEditorReferenceIds,
    getAnnotationReferencedContentMeasurementKey,
    getAnnotationResultContentReadinessKey,
    isCollectionReferenceId,
    mergeReferenceIds,
} from './annotation-reference-helpers'
export const STABLE_NOOP = () => {}
export const SOCIAL_OR_VIDEO_PENDING_IMPORT_TYPES = new Set([
    'youtube',
    'youtubeChannel',
    'twitter',
    'twitterProfile',
    'reddit',
    'subreddit',
    'facebook',
    'tiktok',
    'rumble',
    'rumbleChannel',
    'instagram',
    'instagramProfile',
    'linkedin',
    'pinterest',
])
export const RESULT_CARD_MENU_SHORTCUT_ACTION_IDS = new Set<ShortcutActionId>([
    'savePage',
    'createHighlight',
    'showNotes',
    'askAi',
    'addTag',
    'showTranscript',
])
export const SPECIAL_TAG_TYPE_TO_ICON = {
    like: HeartIcon,
    retweet: Repeat2Icon,
    bookmark: BookmarkIcon,
    post: PenIcon,
    following: UsersIcon,
    follower: UsersIcon,
} satisfies Record<keyof typeof SPECIAL_TAG_TYPE_TO_NAME, IconSource>
export {
    AnnotationAuthorIdentity,
    buildPublicProfileFallbackFromUserRecord,
} from './annotation-author-identity'
export type SearchResultPreviewMode = 'chunks' | 'original-content'
export type AnnotationHighlightNotePreviewContent = {
    highlightContent: JSONContent
    noteContent: JSONContent
}
export const isAnnotationJsonNode = (value: unknown): value is JSONContent =>
    value != null && typeof value === 'object'
export const getAnnotationJsonChildren = (node: JSONContent): JSONContent[] =>
    Array.isArray(node.content) ? node.content.filter(isAnnotationJsonNode) : []
export const getTrimmedTextValue = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : ''
export const getUserAvatarFallbackColor = (userId: string): string => {
    return getAnonymousUserColor(userId)
}
export const getPendingImportSkeletonVariant = (
    url: string,
): 'web' | 'social-video' =>
    SOCIAL_OR_VIDEO_PENDING_IMPORT_TYPES.has(detectContentType(url))
        ? 'social-video'
        : 'web'
export const isMeaningfulAnnotationJsonNode = (node: JSONContent): boolean => {
    if (getTrimmedTextValue(node.text).length > 0) {
        return true
    }
    if (
        node.type === 'memex-reference' ||
        node.type === 'memex-block-reference' ||
        node.type === 'image'
    ) {
        return true
    }
    return getAnnotationJsonChildren(node).some(isMeaningfulAnnotationJsonNode)
}
export const trimMeaningfulAnnotationBlocks = (
    blocks: JSONContent[],
): JSONContent[] => {
    const firstMeaningfulIndex = blocks.findIndex(
        isMeaningfulAnnotationJsonNode,
    )
    if (firstMeaningfulIndex < 0) {
        return []
    }
    let lastMeaningfulIndex = blocks.length - 1
    while (
        lastMeaningfulIndex >= firstMeaningfulIndex &&
        !isMeaningfulAnnotationJsonNode(blocks[lastMeaningfulIndex])
    ) {
        lastMeaningfulIndex -= 1
    }
    return blocks.slice(firstMeaningfulIndex, lastMeaningfulIndex + 1)
}
export const isAnnotationReferenceNode = (node: JSONContent): boolean =>
    node.type === 'memex-reference' || node.type === 'memex-block-reference'
export const getChatThreadFirstMessageReferenceContentId = (
    entity: ChatThreadEntity,
): string | null => {
    const firstMessageReferenceId = entity.messages
        ?.flatMap((message) => {
            const metadata = getChatMessageMemexMetadata(message)
            const editorContent = getChatMessageEditorContent(message)
            return [
                ...(metadata?.reference_content_entity_ids ?? []),
                ...(editorContent
                    ? extractMemexReferenceIdsFromJSONContent(editorContent)
                    : []),
            ]
        })
        .find((referenceId) => !isCollectionReferenceId(referenceId))
    const firstReferenceId =
        firstMessageReferenceId ??
        entity.reference_content_ids?.find(
            (referenceId) => !isCollectionReferenceId(referenceId),
        )
    if (!firstReferenceId) {
        return null
    }
    return firstReferenceId
}
export const isTextSelectorReference = ({
    referenceId,
    contentEntitiesById,
}: {
    referenceId: string
    contentEntitiesById: Record<string, ContentEntity>
}): boolean => {
    const referencedEntity = resolveEntityFromCache(
        contentEntitiesById,
        referenceId,
    )
    return (
        referencedEntity?.type === 'selector' &&
        (referencedEntity.selector_type === 'text_selector' ||
            referencedEntity.selector_type === 'text_chunk')
    )
}
export const getAnnotationHighlightNotePreviewContent = ({
    annotationContent,
    contentEntitiesById,
    relatedContentIds,
}: {
    annotationContent: unknown
    contentEntitiesById: Record<string, ContentEntity>
    relatedContentIds?: string[]
}): AnnotationHighlightNotePreviewContent | null => {
    if (!isAnnotationJsonNode(annotationContent)) {
        return null
    }
    const blocks = trimMeaningfulAnnotationBlocks(
        getAnnotationJsonChildren(annotationContent),
    )
    const [highlightBlock, ...noteBlocks] = blocks
    if (!highlightBlock || noteBlocks.length === 0) {
        return null
    }
    if (
        !isAnnotationReferenceNode(highlightBlock) ||
        !(relatedContentIds ?? []).some((referenceId) =>
            isTextSelectorReference({
                referenceId,
                contentEntitiesById,
            }),
        )
    ) {
        return null
    }
    const trimmedNoteBlocks = trimMeaningfulAnnotationBlocks(noteBlocks)
    if (trimmedNoteBlocks.length === 0) {
        return null
    }
    return {
        highlightContent: {
            type: 'doc',
            content: [highlightBlock],
        },
        noteContent: {
            type: 'doc',
            content: trimmedNoteBlocks,
        },
    }
}
const ReferenceHeaderFaviconLoadingFallback = () => (
    <GlobeIcon size="18px" className="shrink-0 opacity-45" />
)
export const ReferenceHeaderIcon = ({
    entity,
    bgModules,
    runtimeConfig,
}: {
    entity: ContentEntity
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig: ImageUrlRuntimeConfig
}) => {
    if (entity.type === 'pdf') {
        return <FileTextIcon size="22px" className="shrink-0" />
    }
    if (
        entity.type === 'book' ||
        (entity.type === 'audiobook' &&
            (entity.source_identity === 'kindle' || entity.kindle != null))
    ) {
        return <Icon icon="kindleMonochrome" size="22px" />
    }
    if (
        entity.type === 'youtube' ||
        entity.type === 'youtubeShorts' ||
        entity.type === 'youtubeChannel'
    ) {
        return <Icon icon="youtubeLogo" size="22px" originalImage />
    }
    const faviconCandidates = getFaviconCandidateSources(entity, runtimeConfig)
    if (!faviconCandidates.src && faviconCandidates.fallbackSrcs.length === 0) {
        return null
    }
    return (
        <CachedImage
            src={faviconCandidates.src}
            fallbackSrcs={faviconCandidates.fallbackSrcs}
            retryUnavailable={{
                maxAttempts: 5,
                intervalMs: 5_000,
            }}
            retryUnavailableFallbackSrcs={
                faviconCandidates.retryUnavailableFallbackSrcs
            }
            maxAgeMs={FAVICON_IMAGE_CACHE_TTL_MS}
            component="img"
            loadingFallback={<ReferenceHeaderFaviconLoadingFallback />}
            bgModules={bgModules}
            className="size-4.5"
        />
    )
}
export const getCanonicalImageId = (
    entity: ImageContentEntity & {
        contentEntityId?: string
    },
): string => entity.contentEntityId ?? entity.id
export const getStoredWebPreviewAssetContentId = (
    entity: (PageEntity | SubstackPostEntity) & {
        content_id?: string
        contentEntityId?: string
    },
): string => entity.content_id ?? entity.contentEntityId ?? entity.id
export const getResultCardSnippets = (params: {
    propsSnippets?: SearchSnippet[]
}): SearchSnippet[] | undefined => params.propsSnippets
export const hasTwitterQuoteReference = (entity: ContentEntity): boolean =>
    entity.type === 'twitter' &&
    typeof (entity as TweetContentEntity).quote_tweet === 'string' &&
    (entity as TweetContentEntity).quote_tweet!.trim().length > 0
export const estimateTweetTextLineCount = (text: string): number =>
    text
        .split(/\n+/)
        .reduce(
            (lineCount, line) =>
                lineCount + Math.max(1, Math.ceil(line.trim().length / 56)),
            0,
        )
export const getTweetDisplayText = (entity: TweetContentEntity): string =>
    decodeHTML(entity.text)
        ?.replace(/https:\/\/t\.co\/\w+/g, '')
        .trim() ?? ''
export const getMissingTwitterQuoteTweetContentId = (params: {
    entity: ContentEntity
    contentEntitiesById: Record<string, ContentEntity>
}): string | null => {
    if (!hasTwitterQuoteReference(params.entity)) {
        return null
    }
    const quoteTweetContentId = (params.entity as TweetContentEntity)
        .quote_tweet
    if (!quoteTweetContentId) {
        return null
    }
    const quotedTweetEntity = resolveEntityFromCache(
        params.contentEntitiesById,
        quoteTweetContentId,
    )
    return quotedTweetEntity?.type === 'twitter' ? null : quoteTweetContentId
}
export const buildContentEntityCacheMap = (
    entities: ContentEntity[],
): Record<string, ContentEntity> =>
    Object.fromEntries(buildLoadedContentEntityCacheEntries(entities))
export const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/
export const QUOTE_TWEET_ROOT_TEXT_LINE_CLAMP = SHRUNK_TEXT_LINES_WITH_MEDIA
export const PDF_STATUS_VALUES = new Set([
    'pending',
    'queued',
    'running',
    'completed',
    'failed',
    'indexing-started',
    'indexing-done',
])
export type PdfIngestionStatus =
    | 'pending'
    | 'queued'
    | 'running'
    | 'completed'
    | 'failed'
    | 'indexing-started'
    | 'indexing-done'
export const getPdfIngestionStatus = (
    entity: SearchResultEntity,
): PdfIngestionStatus | undefined => {
    if (entity.type !== 'pdf') {
        return undefined
    }
    const status = (
        entity as SearchResultEntity & {
            status?: unknown
        }
    ).status
    if (typeof status !== 'string') {
        return undefined
    }
    return PDF_STATUS_VALUES.has(status)
        ? (status as PdfIngestionStatus)
        : undefined
}
export const isPdfIndexingStatusInProgress = (
    status: PdfIngestionStatus | undefined,
): boolean =>
    status != null &&
    status !== 'completed' &&
    status !== 'indexing-done' &&
    status !== 'failed'
export const shouldShowResultCardUnsortedPill = (params: {
    hasTags: boolean
    disableActions?: boolean
    uploadStatusPill: React.ReactNode
    isFakeEntity: boolean
    isCompletedPendingImage: boolean
}): boolean =>
    !params.disableActions &&
    !params.hasTags &&
    params.uploadStatusPill == null &&
    (!params.isFakeEntity || params.isCompletedPendingImage)
export const PLACEHOLDER_YOUTUBE_PUBLISHED_AT_WINDOW_MS = 300000
export const isLikelyPlaceholderYoutubePublishedAt = (
    entity: YoutubeContentEntity,
): boolean => {
    if (
        typeof entity.published_at !== 'number' ||
        !Number.isFinite(entity.published_at)
    ) {
        return true
    }
    const createdAt = entity.created_at
    if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
        return false
    }
    return (
        Math.abs(entity.published_at - createdAt) <=
        PLACEHOLDER_YOUTUBE_PUBLISHED_AT_WINDOW_MS
    )
}
export const getFacebookMediaUrl = (
    assetId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: getGlobalImageAssetPath(assetId),
        },
        runtimeConfig,
    )
export const getInstagramMediaUrl = (
    assetId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: getGlobalImageAssetPath(assetId),
        },
        runtimeConfig,
    )
export const getRedditMediaUrl = (
    assetId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: getGlobalImageAssetPath(assetId),
        },
        runtimeConfig,
    )
export const getTwitterMediaUrl = (
    assetId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: getGlobalImageAssetPath(assetId),
        },
        runtimeConfig,
    )
export const getTwitterAvatarUrl = (
    authorHandle: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/twitter/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`,
        },
        runtimeConfig,
    )
export const getTwitterBannerUrl = (
    authorHandle: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: `images/banners/twitter/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`,
        },
        runtimeConfig,
    )
export const getFacebookAvatarUrl = (
    authorId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/facebook/${authorId}`,
        },
        runtimeConfig,
    )
export const getInstagramAvatarUrl = (
    authorHandle: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/instagram/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`,
        },
        runtimeConfig,
    )
export const getSubredditAvatarUrl = (
    subredditId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/reddit/${subredditId}`,
        },
        runtimeConfig,
    )
export const getSubredditBannerUrl = (
    subredditId: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string =>
    getPublicAssetUrl(
        {
            path: `images/banners/reddit/${subredditId}`,
        },
        runtimeConfig,
    )
export type ImageCandidate = {
    primary?: string
    fallback?: string
}
export type SocialMediaPreviewItem = {
    key: string
    preview: ImageCandidate
    isVideo: boolean
    mediaIndex: number
    durationLabel?: string
}
export const trimNonEmptyString = (
    value?: string | null,
): string | undefined => {
    if (typeof value !== 'string') {
        return undefined
    }
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}
export const getDisplayHost = (url: string | undefined): string | undefined => {
    const trimmed = trimNonEmptyString(url)
    if (!trimmed) {
        return undefined
    }
    const withProtocol = /^(?:[a-z][a-z\d+\-.]*:)?\/\//i.test(trimmed)
        ? trimmed
        : `https://${trimmed}`
    try {
        return new URL(withProtocol).hostname.replace(/^www\./, '')
    } catch {
        return undefined
    }
}
export const buildImageCandidate = (params: {
    originalUrl?: string
    assetId?: string
    getAssetUrl: (assetId: string) => string
    preferStoredAsset?: boolean
}): ImageCandidate | null => {
    const originalUrl = trimNonEmptyString(params.originalUrl)
    const assetId = trimNonEmptyString(params.assetId)
    const storedAssetUrl = assetId ? params.getAssetUrl(assetId) : undefined
    const primary = params.preferStoredAsset ? storedAssetUrl : originalUrl
    const fallback = params.preferStoredAsset ? originalUrl : storedAssetUrl
    if (!primary && !fallback) {
        return null
    }
    return {
        primary,
        fallback,
    }
}
export const getImageCandidateSource = (
    candidate: ImageCandidate | null | undefined,
): string | undefined => candidate?.primary ?? candidate?.fallback
export const getImageCandidateKey = (
    candidate: ImageCandidate,
    fallbackKey: string,
): string => candidate.primary ?? candidate.fallback ?? fallbackKey
export const getMatchedSearchChunks = (
    chunkMatches?: SearchResultEntity['searchChunkMatches'],
) => {
    if (!chunkMatches?.length) {
        return []
    }
    return chunkMatches.flatMap((context) =>
        context.chunks.filter(
            (chunk) => chunk.id === context.matchedSourceContentId,
        ),
    )
}
export const getMatchedMediaIndices = (
    chunkMatches?: SearchResultEntity['searchChunkMatches'],
): Set<number> => {
    const mediaIndices = new Set<number>()
    for (const chunk of getMatchedSearchChunks(chunkMatches)) {
        const metadata =
            chunk.metadata != null && typeof chunk.metadata === 'object'
                ? (chunk.metadata as {
                      media_index?: unknown
                  })
                : {}
        if (
            typeof metadata.media_index === 'number' &&
            Number.isFinite(metadata.media_index)
        ) {
            mediaIndices.add(metadata.media_index)
        }
    }
    return mediaIndices
}
export const hasImageBackedChunkMatch = (
    chunkMatches?: SearchResultEntity['searchChunkMatches'],
): boolean =>
    getMatchedSearchChunks(chunkMatches).some((chunk) => {
        if (chunk.type === 'image_description') {
            return true
        }
        const metadata =
            chunk.metadata != null && typeof chunk.metadata === 'object'
                ? (chunk.metadata as {
                      media_index?: unknown
                  })
                : {}
        return (
            typeof metadata.media_index === 'number' &&
            Number.isFinite(metadata.media_index)
        )
    })
export const MAX_VISIBLE_MATCH_SNIPPETS = 3
export const mergeSnippetTimestampsFromChunkMatches = (params: {
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
}): SearchSnippet[] => {
    const directSnippets = params.snippets ?? []
    const chunkDerivedSnippets = extractSnippetsFromChunkMatches(
        params.chunkMatches,
        MAX_VISIBLE_MATCH_SNIPPETS,
    ) as SearchSnippet[]
    if (directSnippets.length === 0) {
        return chunkDerivedSnippets
    }
    if (!chunkDerivedSnippets.some(isTimestampSearchSnippet)) {
        return directSnippets
    }
    return directSnippets.map((snippet, index) => {
        if (isTimestampSearchSnippet(snippet)) {
            return snippet
        }
        const exactTimestampMatch = chunkDerivedSnippets.find(
            (candidate) =>
                isTimestampSearchSnippet(candidate) &&
                candidate.text === snippet,
        )
        if (exactTimestampMatch) {
            return exactTimestampMatch
        }
        const indexedCandidate = chunkDerivedSnippets[index]
        if (
            indexedCandidate != null &&
            isTimestampSearchSnippet(indexedCandidate) &&
            indexedCandidate.text === snippet
        ) {
            return indexedCandidate
        }
        return snippet
    })
}
export const renderMatchSnippetDescriptions = (params: {
    snippets?: SearchSnippet[]
    query?: string
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    shouldShrink?: boolean
    renderLatex?: boolean
    maxVisibleSnippets?: number
    clampRowsToOneLine?: boolean
}): React.ReactNode | null => {
    const displaySnippets = mergeSnippetTimestampsFromChunkMatches({
        snippets: params.snippets,
        chunkMatches: params.chunkMatches,
    })
    if (!displaySnippets.length) {
        return null
    }
    return displaySnippets
        .slice(0, params.maxVisibleSnippets ?? MAX_VISIBLE_MATCH_SNIPPETS)
        .map((snippet, index) => (
            <div
                key={index}
                data-match-snippet-preview={index === 0 ? 'true' : undefined}
                data-line-clamp={params.clampRowsToOneLine ? '1' : undefined}
                className={cn(
                    'text-base text-muted-foreground block relative py-2 px-3 bg-card',
                    cn('wrap-anywhere', 'break-words'),
                    params.shouldShrink &&
                        index === 0 &&
                        cn(
                            'max-h-50',
                            'overflow-hidden',
                            'after:absolute',
                            'after:inset-x-0',
                            'after:bottom-0',
                            'after:h-7.5',
                            'after:pointer-events-none',
                        ),
                    (params.clampRowsToOneLine ? 1 : undefined) != null &&
                        cn(
                            'flex',
                            'items-center',
                            'gap-2',
                            'overflow-hidden',
                            'text-ellipsis',
                            'whitespace-nowrap',
                        ),
                    'not-last:mb-3',
                )}
            >
                {isTimestampSearchSnippet(snippet) ? (
                    <Badge className="mb-2">
                        {formatSecondsToHHMMSS(snippet.offset)}
                    </Badge>
                ) : null}
                <span
                    className={cn(
                        'whitespace-pre-line wrap-anywhere break-words',
                        params.clampRowsToOneLine &&
                            'block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
                    )}
                >
                    <HighlightedText
                        text={
                            isTimestampSearchSnippet(snippet)
                                ? snippet.text
                                : snippet
                        }
                        query={params.query ?? ''}
                        renderLatex={params.renderLatex}
                    />
                </span>
            </div>
        ))
}
export const isTimestampSearchSnippet = (
    snippet: SearchSnippet,
): snippet is {
    text: string
    offset: number
} => typeof snippet !== 'string'
export const buildSocialMediaPreviewItems = (params: {
    mediaEntries: Array<SocialPostMediaEntry | TweetMediaEntry>
    getAssetUrl: (assetId: string) => string
    preferStoredAssets?: boolean
}): SocialMediaPreviewItem[] =>
    params.mediaEntries.flatMap((entry, index) => {
        if (entry.type === 'youtube') {
            return []
        }
        const preview =
            entry.type === 'video'
                ? buildImageCandidate({
                      originalUrl: entry.thumbnail?.original_url,
                      assetId: entry.thumbnail?.asset_id,
                      getAssetUrl: params.getAssetUrl,
                      preferStoredAsset: params.preferStoredAssets,
                  })
                : buildImageCandidate({
                      originalUrl: entry.original_url,
                      assetId: entry.asset_id,
                      getAssetUrl: params.getAssetUrl,
                      preferStoredAsset: params.preferStoredAssets,
                  })
        if (preview == null) {
            return []
        }
        return [
            {
                key: `${entry.type}-${index}-${getImageCandidateKey(preview, `preview-${index}`)}`,
                preview,
                isVideo: entry.type === 'video',
                mediaIndex: index,
                durationLabel:
                    entry.type === 'video'
                        ? formatVideoDuration(entry)
                        : undefined,
            },
        ]
    })
const formatVideoDuration = (video: VideoMediaEntry): string | undefined => {
    const durationInSeconds = getVideoMediaDurationSeconds(video)
    return durationInSeconds != null
        ? formatSecondsToHHMMSS(durationInSeconds)
        : undefined
}
export type ResultCardAnnotationHydrationState =
    | 'idle'
    | 'running'
    | 'success'
    | 'partial-error'
export interface QuotedTweetExpansionState {
    canExpandQuotedTweet: boolean
    shouldExpandQuotedTweet: boolean
}

const DEFAULT_QUOTED_TWEET_EXPANSION_STORE: LogicStateStore<QuotedTweetExpansionState> =
    {
        state: {
            canExpandQuotedTweet: true,
            shouldExpandQuotedTweet: false,
        },
        subscribe: () => () => {},
    }

export const QuotedTweetExpansionContext = createContext<
    LogicStateStore<QuotedTweetExpansionState>
>(DEFAULT_QUOTED_TWEET_EXPANSION_STORE)
export const SocialMediaPreviewGrid = ({
    items,
    alt,
    matchedMediaIndices,
    shouldResolve,
    bgModules,
}: {
    items: SocialMediaPreviewItem[]
    alt?: string
    matchedMediaIndices?: Set<number>
    shouldResolve?: boolean
    bgModules?: ExtUIContextType['bgModules']
}) => {
    const visibleItems = items.slice(0, 4)
    const overflowCount = Math.max(items.length - visibleItems.length, 0)
    if (visibleItems.length === 0) {
        return null
    }
    if (visibleItems.length === 1) {
        const [item] = visibleItems
        const src = getImageCandidateSource(item.preview)
        if (!src) {
            return null
        }
        return (
            <div
                data-media-match={
                    matchedMediaIndices?.has(item.mediaIndex)
                        ? 'true'
                        : undefined
                }
                data-testid="social-media-preview-grid"
                data-video-preview={item.isVideo ? 'true' : undefined}
                className="f3-ThumbnailContainer relative aspect-video w-full overflow-hidden bg-card"
            >
                <CachedImage
                    src={src}
                    fallbackSrc={
                        item.preview.primary ? item.preview.fallback : undefined
                    }
                    alt={alt}
                    component="img"
                    shouldResolve={shouldResolve}
                    bgModules={bgModules}
                    className="block size-full object-cover object-center"
                />
                {item.durationLabel ? (
                    <Badge
                        variant="secondary"
                        className="pointer-events-none absolute top-2 left-2"
                    >
                        {item.durationLabel}
                    </Badge>
                ) : null}
                {item.isVideo && <VideoPlayIndicator />}
            </div>
        )
    }
    return (
        <div
            data-testid="social-media-preview-grid"
            data-preview-count={items.length}
            className={cn(
                'f3-SocialMediaPreviewGridContainer grid gap-1 overflow-hidden w-full min-h-0 aspect-video',
                visibleItems.length === 1 ? 'grid-cols-1' : 'grid-cols-2',
            )}
        >
            {visibleItems.map((item, index) => {
                const src = getImageCandidateSource(item.preview)
                const shouldShowOverflow = overflowCount > 0 && index === 3
                if (!src) {
                    return null
                }
                return (
                    <div
                        key={item.key}
                        data-media-match={
                            matchedMediaIndices?.has(item.mediaIndex)
                                ? 'true'
                                : undefined
                        }
                        data-testid="social-media-preview-tile"
                        data-video-preview={item.isVideo ? 'true' : undefined}
                        className={cn(
                            'relative min-w-0 min-h-0 overflow-hidden bg-card',
                        )}
                    >
                        <CachedImage
                            src={src}
                            fallbackSrc={
                                item.preview.primary
                                    ? item.preview.fallback
                                    : undefined
                            }
                            component="img"
                            shouldResolve={shouldResolve}
                            bgModules={bgModules}
                            className="w-full h-full object-cover min-w-0 min-h-0 block"
                        />
                        {item.durationLabel ? (
                            <span
                                className={cn(
                                    'absolute top-2 left-2 z-1 py-0.5 px-1.5 text-foreground text-xs pointer-events-none',
                                )}
                            >
                                {item.durationLabel}
                            </span>
                        ) : null}
                        {item.isVideo && !shouldShowOverflow && (
                            <VideoPlayIndicator />
                        )}
                        {shouldShowOverflow && (
                            <div
                                data-testid="social-media-overflow-indicator"
                                className={cn(
                                    'absolute inset-0 flex items-center justify-center',
                                )}
                            >
                                {
                                    <span className="min-w-auto box-content inline">
                                        {'+'}
                                        {overflowCount}
                                    </span>
                                }
                            </div>
                        )}
                    </div>
                )
            })}
        </div>
    )
}

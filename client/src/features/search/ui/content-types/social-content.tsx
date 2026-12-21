import type { CSSProperties, ReactNode, Ref } from 'react'
import type { ResultCardViewMode } from '../result-cards/logic'
import type {
    SearchResultEntity,
    SearchSnippet,
} from '../search-container/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { SearchResultDateFormatConfig } from '@app/common/features/users/types'
import type {
    FacebookContentEntity,
    RedditContentEntity,
    TweetContentEntity,
} from '@app/common/features/page-interactions/types'
import type { IconSource } from '@/features/icons/types'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { getPublicAssetUrl } from '@/utils/image-url'
import { extractSnippetsFromChunkMatches } from '../../utils'
import { SHRUNK_TEXT_LINES_WITH_MEDIA } from '../result-cards/constants'
import { HighlightedText, MarkdownContent } from '../result-cards/utils'
import { PlainTextContent } from '../result-cards/utils/plain-text-content'
import { formatSearchResultDate } from '../result-cards/utils/format-search-result-date'
import {
    estimateTweetTextLineCount,
    getTweetDisplayText,
    hasTwitterQuoteReference,
} from '../result-cards/utils/top-level-helpers'
import type { ContentTypeRenderParams } from './render-spec'
import { SocialAuthorHeader } from './social-author-header'
import { ResultCardDescriptionSkeleton } from './result-card-skeletons'

export const getSocialPostDisplayText = (
    entity: TweetContentEntity | RedditContentEntity | FacebookContentEntity,
): string =>
    entity.type === 'twitter' ? getTweetDisplayText(entity) : entity.text || ''

const QUOTE_TWEET_ROOT_TEXT_LINE_CLAMP = SHRUNK_TEXT_LINES_WITH_MEDIA

const getTwitterAvatarUrl = (
    authorHandle: string,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/twitter/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`,
        },
        runtimeConfig,
    )

const getFacebookAvatarUrl = (
    authorId: string,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/facebook/${authorId}`,
        },
        runtimeConfig,
    )

const getRedditSubredditAvatarUrl = (
    entity: Pick<RedditContentEntity, 'subreddit_id'>,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined => {
    const subredditId = entity.subreddit_id?.trim()
    return subredditId
        ? getPublicAssetUrl(
              {
                  path: `images/avatars/reddit/${subredditId}`,
              },
              runtimeConfig,
          )
        : undefined
}

const getRedditAuthorAvatarUrl = (
    authorHandle: string | undefined,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined => {
    const normalizedHandle = normalizeSocialAccountHandle(authorHandle)
    return normalizedHandle
        ? getPublicAssetUrl(
              {
                  path: `images/avatars/reddit/${normalizedHandle}`,
              },
              runtimeConfig,
          )
        : undefined
}

const MAX_VISIBLE_MATCH_SNIPPETS = 3

const isTimestampSearchSnippet = (
    snippet: SearchSnippet,
): snippet is {
    text: string
    offset: number
} => typeof snippet !== 'string'

const mergeSnippetTimestampsFromChunkMatches = (params: {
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

const renderMatchSnippetDescriptions = (params: {
    snippets?: SearchSnippet[]
    query?: string
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    shouldShrink?: boolean
    renderLatex?: boolean
    maxVisibleSnippets?: number
    clampRowsToOneLine?: boolean
}): ReactNode | null => {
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
                    false,
                    'not-last:mb-3',
                    cn(
                        params.shouldShrink &&
                            index === 0 &&
                            'max-h-50 overflow-hidden',
                        (params.clampRowsToOneLine ? 1 : undefined) != null &&
                            'flex items-center gap-2 overflow-hidden text-ellipsis whitespace-nowrap',
                    ),
                )}
            >
                {isTimestampSearchSnippet(snippet) ? (
                    <Badge className={cn('shrink-0', undefined)}>
                        {formatSecondsToHHMMSS(snippet.offset)}
                    </Badge>
                ) : null}
                <span
                    className={cn(
                        'whitespace-pre-line',
                        cn('wrap-anywhere', 'break-words'),
                        params.clampRowsToOneLine && 'block min-w-0 truncate',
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

type ShrinkableTextBodyRenderProps = {
    textBodyRef?: Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}

export const SocialContent = ({
    entity,
    showAuthorImageLoading = false,
    isStreamingImport = false,
    query = '',
    platformIcon,
    snippets = [],
    chunkMatches,
    shouldResolveImages,
    viewMode,
    allowQuotedTweet = true,
    isCompact = false,
    bgModules,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    listMetadataTags,
    searchResultDateFormat,
    runtimeConfig,
}: {
    entity: TweetContentEntity | RedditContentEntity | FacebookContentEntity
    showAuthorImageLoading?: boolean
    isStreamingImport?: boolean
    query?: string
    platformIcon: IconSource
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    shouldResolveImages?: boolean
    viewMode?: ResultCardViewMode
    allowQuotedTweet?: boolean
    isCompact?: boolean
    bgModules?: ExtUIContextType['bgModules']
    listMetadataTags?: ReactNode
    searchResultDateFormat?: SearchResultDateFormatConfig
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
} & ShrinkableTextBodyRenderProps) => {
    const isTwitter = entity.type === 'twitter'
    const isReddit = entity.type === 'reddit'
    const isFacebook = entity.type === 'facebook'
    let cleanText = getSocialPostDisplayText(entity)
    let authorImageUrl: string | undefined
    let authorImageFallbackUrl: string | undefined
    let author_handlePrefix = ''
    const authorHandle = entity.author_handle?.trim() || undefined
    let displayedAuthorHandle = authorHandle
    const authorName =
        entity.author_name?.trim() || authorHandle || 'Unknown author'
    if (isTwitter) {
        if (authorHandle) {
            authorImageUrl = `https://unavatar.io/twitter/${authorHandle}`
            authorImageFallbackUrl = getTwitterAvatarUrl(
                authorHandle,
                runtimeConfig,
            )
        }
        author_handlePrefix = '@'
    } else if (isReddit) {
        const redditEntity = entity as RedditContentEntity
        const subredditAvatarUrl = getRedditSubredditAvatarUrl(
            redditEntity,
            runtimeConfig,
        )
        const subredditName = redditEntity.subreddit_name
            ?.trim()
            .replace(/^r\//i, '')
        if (subredditName) {
            displayedAuthorHandle = subredditName
            author_handlePrefix = 'r/'
        }
        authorImageUrl = getRedditAuthorAvatarUrl(
            redditEntity.author_handle,
            runtimeConfig,
        )
        authorImageFallbackUrl =
            redditEntity.author_favicon_url ||
            subredditAvatarUrl ||
            redditEntity.subreddit_favicon_url
    } else if (isFacebook) {
        const facebookEntity = entity as FacebookContentEntity
        cleanText = facebookEntity.text
        authorImageUrl = getFacebookAvatarUrl(
            facebookEntity.author_id,
            runtimeConfig,
        )
        author_handlePrefix = authorHandle ? '@' : ''
    }
    const title = isReddit ? (entity as RedditContentEntity).title : undefined
    const matchDescriptions = renderMatchSnippetDescriptions({
        snippets,
        query,
        chunkMatches,
        shouldShrink: isCompact,
    })
    const hasQuotedTweetReference =
        allowQuotedTweet && hasTwitterQuoteReference(entity)
    const shouldClampTwitterTextBody =
        !isTwitter ||
        collapsedTextLines == null ||
        estimateTweetTextLineCount(cleanText) > collapsedTextLines
    const shouldCompressQuotedRootText =
        hasQuotedTweetReference && isCompact && shouldClampTwitterTextBody
    const shouldClampSocialTextBody =
        isTextBodyClamped === true && shouldClampTwitterTextBody
    const socialMarkdownClampLines = shouldClampSocialTextBody
        ? collapsedTextLines
        : shouldCompressQuotedRootText
          ? QUOTE_TWEET_ROOT_TEXT_LINE_CLAMP
          : undefined
    const textBodyContainerProps = {
        'data-testid': 'shrinkable-text-body',
        'data-is-clamped': shouldClampSocialTextBody ? 'true' : undefined,
        'data-line-clamp': collapsedTextLines?.toString(),
    }
    const publishedAt =
        isTwitter &&
        typeof (entity as TweetContentEntity).published_at === 'number' &&
        Number.isFinite((entity as TweetContentEntity).published_at)
            ? (entity as TweetContentEntity).published_at
            : undefined
    const formattedPublishedDate =
        publishedAt != null
            ? formatSearchResultDate(publishedAt, searchResultDateFormat)
            : undefined
    const metadataParts = isTwitter
        ? [
              authorHandle
                  ? `${author_handlePrefix}${authorHandle}`
                  : undefined,
              formattedPublishedDate,
          ]
        : undefined
    const showDescriptionSkeleton =
        isStreamingImport && !matchDescriptions && !cleanText && !title
    return (
        <>
            <SocialAuthorHeader
                isAuthorImageLoading={
                    showAuthorImageLoading ||
                    (isStreamingImport &&
                        !authorImageUrl &&
                        !authorImageFallbackUrl)
                }
                showAuthorNameSkeleton={isStreamingImport && !authorName.trim()}
                authorImageUrl={authorImageUrl}
                authorImageFallbackUrl={authorImageFallbackUrl}
                authorName={authorName}
                authorHandle={displayedAuthorHandle}
                authorHandlePrefix={author_handlePrefix}
                metadataParts={metadataParts}
                platformIcon={platformIcon}
                metadataIconSize={isTwitter ? '14px' : undefined}
                showAvatarPlatformBadge={!isTwitter && !isReddit}
                query={query}
                shouldResolveImages={shouldResolveImages}
                viewMode={viewMode}
                listMetadataTags={listMetadataTags}
                bgModules={bgModules}
            />
            <div className="result-card-text-section">
                {title && (
                    <div
                        data-result-card-mobile-action-target="true"
                        className={cn(
                            'f3-SocialTitle mt-2',
                            cn('wrap-anywhere', 'break-words'),
                        )}
                    >
                        <HighlightedText text={title} query={query} />
                    </div>
                )}
                {showDescriptionSkeleton ? (
                    <div className="pt-1">
                        <ResultCardDescriptionSkeleton viewMode={viewMode} />
                    </div>
                ) : matchDescriptions ? (
                    <div
                        className={cn(
                            'min-w-0',
                            isTextBodyClamped === true &&
                                collapsedTextLines != null &&
                                cn(
                                    'line-clamp-(--shrinkable-text-body-10)',
                                    'max-h-(--shrinkable-text-max-height)',
                                    'text-ellipsis',
                                ),
                            undefined,
                        )}
                        style={
                            {
                                '--shrinkable-text-body-10': collapsedTextLines,
                                '--shrinkable-text-max-height':
                                    collapsedTextLines != null
                                        ? `calc(${collapsedTextLines} * 1.7em + 0.35em)`
                                        : undefined,
                            } as CSSProperties
                        }
                        ref={textBodyRef}
                        data-testid="shrinkable-text-body"
                        data-is-clamped={
                            isTextBodyClamped === true ? 'true' : undefined
                        }
                        data-line-clamp={collapsedTextLines?.toString()}
                    >
                        {matchDescriptions}
                    </div>
                ) : cleanText ? (
                    <div
                        className={cn(
                            'text-base text-muted-foreground block overflow-visible',
                            cn('wrap-anywhere', 'break-words'),
                            cn(
                                isCompact === false && 'block overflow-visible',
                                socialMarkdownClampLines != null &&
                                    'text-ellipsis',
                            ),
                        )}
                        data-result-card-description="true"
                    >
                        {isFacebook ? (
                            <PlainTextContent
                                ref={textBodyRef}
                                text={cleanText}
                                query={query}
                                clampLines={socialMarkdownClampLines}
                                containerProps={textBodyContainerProps}
                            />
                        ) : (
                            <MarkdownContent
                                ref={textBodyRef}
                                text={cleanText}
                                query={query}
                                preserveLineBreaks={isTwitter}
                                autoLinkTwitterMentions={isTwitter}
                                compactH1={isTwitter}
                                hideLeadingImage={
                                    isTwitter &&
                                    (isCompact || shouldCompressQuotedRootText)
                                }
                                hideImages={
                                    isTwitter &&
                                    (isCompact || shouldCompressQuotedRootText)
                                }
                                roundImages={isTwitter}
                                clampLines={socialMarkdownClampLines}
                                flattenParagraphsForClamp={
                                    socialMarkdownClampLines != null
                                }
                                containerProps={textBodyContainerProps}
                            />
                        )}
                    </div>
                ) : null}
            </div>
        </>
    )
}

import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import { type SocialMediaPreviewItem } from '../result-cards/utils/top-level-helpers'
import { ResultCardFrame } from '@/features/ui-components/ui/result-card-frame'
import { LoadingRowSkeleton } from '../result-cards/loading-row-skeleton'
import { ResultCardMediaSlot } from '../result-cards/media-slot'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Separator } from '@/features/core/ui/coss/separator'
import {
    ContentEntity,
    FacebookContentEntity,
    RedditContentEntity,
    TweetContentEntity,
} from '@app/common/features/page-interactions/types'
import { normalizeRedditMediaEntries } from '@app/common/features/reddit/utils/media'
import { normalizeTwitterMediaEntries } from '@app/common/features/twitter/utils/media'
import { SHRUNK_TEXT_LINES_WITH_MEDIA } from '../result-cards/constants'
import { resolveEntityFromCache } from '../result-cards/logic'
import { ResultCardReferenceContent } from '../result-cards/search-result-details'
import {
    formatDate,
    formatDateTime,
} from '../result-cards/utils/format-search-result-date'
import {
    buildSocialMediaPreviewItems,
    getFacebookMediaUrl,
    getRedditMediaUrl,
    getTwitterMediaUrl,
    hasTwitterQuoteReference,
    SocialMediaPreviewGrid,
} from '../result-cards/utils/top-level-helpers'
import { RowMediaPlaceholder, TweetAuthorMediaPlaceholder } from './annotation'
import { QuotedTweetCard } from './quoted-tweet-card'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import { getSocialPostDisplayText, SocialContent } from './social-content'
import { describeSocialPostTextBody } from './social-text-body'
import { GlobeIcon } from '@/features/icons'

export { SocialContent } from './social-content'
const tweetRow = 'flex box-border w-full min-w-0 min-h-21 items-stretch gap-3'

export const renderSocialPostResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const {
        bgModules,
        cardDataProps,
        contentEntitiesById,
        entity,
        matchedMediaIndices,
        query,
        searchResultDateFormat,
        runtimeConfig,
        shouldShowPendingAuthorImageLoading,
        snippets,
        previewChunkMatches,
        viewMode,
    } = params
    const socialEntity = entity as
        | TweetContentEntity
        | RedditContentEntity
        | FacebookContentEntity
    const isTwitter = socialEntity.type === 'twitter'
    const isReddit = socialEntity.type === 'reddit'
    const isFacebook = socialEntity.type === 'facebook'
    let previewItems: SocialMediaPreviewItem[] = []
    if (isTwitter) {
        const twitterEntity = socialEntity as TweetContentEntity
        previewItems = buildSocialMediaPreviewItems({
            mediaEntries: normalizeTwitterMediaEntries(twitterEntity.media),
            getAssetUrl: (assetId) =>
                getTwitterMediaUrl(assetId, runtimeConfig),
        })
    } else if (isReddit) {
        const redditEntity = socialEntity as RedditContentEntity
        previewItems = buildSocialMediaPreviewItems({
            mediaEntries: normalizeRedditMediaEntries(redditEntity),
            getAssetUrl: (assetId) => getRedditMediaUrl(assetId, runtimeConfig),
        })
    } else if (isFacebook) {
        const facebookEntity = socialEntity as FacebookContentEntity
        previewItems = buildSocialMediaPreviewItems({
            mediaEntries: Array.isArray(facebookEntity.media)
                ? facebookEntity.media
                : [],
            getAssetUrl: (assetId) =>
                getFacebookMediaUrl(assetId, runtimeConfig),
        })
    }
    const hasQuotedTweetReference =
        isTwitter && hasTwitterQuoteReference(socialEntity)
    const quotedTweetContentId = hasQuotedTweetReference
        ? (socialEntity as TweetContentEntity).quote_tweet?.trim()
        : undefined
    const shouldRenderQuotedTweetBlock = quotedTweetContentId != null
    const getQuotedPreview = (
        reference: ContentEntity | null | undefined,
        isCompact: boolean,
    ) => {
        const resolvedQuotedTweet =
            reference?.type === 'twitter'
                ? (reference as TweetContentEntity)
                : undefined
        const quotedTweetPreviewItems = resolvedQuotedTweet
            ? buildSocialMediaPreviewItems({
                  mediaEntries: normalizeTwitterMediaEntries(
                      resolvedQuotedTweet.media,
                  ),
                  getAssetUrl: (assetId) =>
                      getTwitterMediaUrl(assetId, runtimeConfig),
              })
            : []
        const quotedTweetPreviewGrid =
            quotedTweetPreviewItems.length > 0 ? (
                <SocialMediaPreviewGrid
                    items={quotedTweetPreviewItems}
                    matchedMediaIndices={new Set()}
                    bgModules={bgModules}
                />
            ) : null
        const quotedTweetListMedia =
            quotedTweetPreviewGrid ??
            (viewMode === 'list' && resolvedQuotedTweet ? (
                <TweetAuthorMediaPlaceholder
                    entity={resolvedQuotedTweet}
                    bgModules={bgModules}
                />
            ) : null)

        if (viewMode === 'list') {
            return resolvedQuotedTweet ? (
                <blockquote
                    data-testid="twitter-list-quoted-tweet-row"
                    className={tweetRow}
                >
                    <div
                        data-testid="twitter-list-quoted-tweet-media"
                        className="contents"
                    >
                        {
                            <ResultCardMediaSlot
                                viewMode="list"
                                className="m-1"
                            >
                                {quotedTweetListMedia ?? (
                                    <RowMediaPlaceholder entityType="twitter" />
                                )}
                            </ResultCardMediaSlot>
                        }
                    </div>
                    {
                        <div
                            data-testid="twitter-list-quoted-tweet-text"
                            className={cn(
                                "w-full min-w-0 flex flex-col [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:m-4",
                                cn(
                                    "flex-auto self-stretch justify-center [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:justify-start",
                                    undefined,
                                ),
                            )}
                        >
                            {
                                <SocialContent
                                    entity={resolvedQuotedTweet}
                                    query={query}
                                    platformIcon="xLogo"
                                    allowQuotedTweet={false}
                                    isCompact={isCompact}
                                    bgModules={bgModules}
                                    searchResultDateFormat={
                                        searchResultDateFormat
                                    }
                                    runtimeConfig={runtimeConfig}
                                />
                            }
                        </div>
                    }
                </blockquote>
            ) : (
                <LoadingRowSkeleton
                    cardFrame={({
                        children,
                        className,
                        'data-testid': testId,
                    }) => (
                        <div
                            className={cn(tweetRow, className)}
                            data-testid={
                                testId ?? 'twitter-list-quoted-tweet-row'
                            }
                        >
                            {children}
                        </div>
                    )}
                    mediaSlotFrame={({
                        children,
                        className,
                        $anchorToBottom,
                        $hasCollapsedGap,
                        $hasTopSpacing,
                        ...props
                    }) => (
                        <div
                            {...props}
                            className={cn(
                                'relative box-border overflow-hidden m-1 w-40 min-w-40 max-w-40 h-22.5 min-h-22.5 max-h-22.5',
                                $anchorToBottom &&
                                    !$hasCollapsedGap &&
                                    !$hasTopSpacing &&
                                    'pt-1',
                                className,
                            )}
                        >
                            {children}
                        </div>
                    )}
                    viewMode="list"
                    testId="twitter-quoted-tweet-loading"
                    className={cn('w-full', undefined)}
                />
            )
        }
        return resolvedQuotedTweet ? (
            <QuotedTweetCard
                {...cardDataProps}
                entity={resolvedQuotedTweet}
                query={query}
                media={quotedTweetPreviewGrid}
                runtimeConfig={runtimeConfig}
                outerCardWidthPx={params.props.widthMeasurementKey}
                NestedResultCard={params.NestedResultCard}
            />
        ) : (
            <LoadingRowSkeleton
                cardFrame={({
                    children,
                    className,
                    $viewMode,
                    'data-view-mode': mode,
                    ...props
                }) => (
                    <ResultCardFrame
                        {...props}
                        className={cn('result-card-frame', className)}
                        data-view-mode={mode ?? $viewMode ?? 'list'}
                        $viewMode={
                            mode === 'grid' ? 'grid' : ($viewMode ?? 'list')
                        }
                        $suppressHoverStyle
                    >
                        {children}
                    </ResultCardFrame>
                )}
                mediaSlotFrame={({
                    children,
                    className,
                    $anchorToBottom,
                    $hasCollapsedGap,
                    $hasTopSpacing,
                    ...props
                }) => (
                    <div
                        {...props}
                        className={cn(
                            'relative box-border overflow-hidden m-1 w-40 min-w-40 max-w-40 h-22.5 min-h-22.5 max-h-22.5',
                            $anchorToBottom &&
                                !$hasCollapsedGap &&
                                !$hasTopSpacing &&
                                'pt-1',
                            className,
                        )}
                    >
                        {children}
                    </div>
                )}
                viewMode={viewMode}
                testId="twitter-quoted-tweet-loading"
                className={cn('aspect-video min-h-37.5 w-full', undefined)}
            />
        )
    }
    const quotedTweetMedia =
        quotedTweetContentId != null ? (
            <ResultCardReferenceContent
                referenceId={quotedTweetContentId}
                expectedType="twitter"
                quotedContentLoad={params.quotedContentLoad}
                entity={resolveEntityFromCache(
                    contentEntitiesById,
                    quotedTweetContentId,
                )}
            >
                {(reference) => getQuotedPreview(reference, false)}
            </ResultCardReferenceContent>
        ) : null

    const socialMediaPreview =
        previewItems.length > 0 ? (
            <SocialMediaPreviewGrid
                items={previewItems}
                matchedMediaIndices={matchedMediaIndices}
                bgModules={bgModules}
            />
        ) : null
    const socialListMedia =
        socialMediaPreview ??
        (viewMode === 'list' && isTwitter ? (
            <TweetAuthorMediaPlaceholder
                entity={socialEntity as TweetContentEntity}
                bgModules={bgModules}
            />
        ) : null)
    const shouldRenderQuotedTweetAsListRows =
        viewMode === 'list' && shouldRenderQuotedTweetBlock
    const spec: ContentTypeRenderSpec = {
        actionsPosition: 'top-right',
        tooltip:
            params.initialTooltip ||
            `${isTwitter && (socialEntity as TweetContentEntity).published_at ? `Published ${formatDate((socialEntity as TweetContentEntity).published_at!)} | ` : ''}Saved ${formatDateTime(socialEntity.created_at)}`,
        useOverlayCollapseControl: isTwitter,
    }
    if (shouldRenderQuotedTweetAsListRows) {
        spec.wrapListContentColumn = false
        spec.suppressRowMediaPlaceholder = true
    }
    if (socialMediaPreview && quotedTweetMedia) {
        spec.media = (
            <div className={cn('flex flex-col gap-2')}>
                <div className="overflow-hidden rounded-2xl">
                    {socialMediaPreview}
                </div>
                {quotedTweetMedia}
            </div>
        )
    } else {
        spec.media = socialMediaPreview ?? quotedTweetMedia
    }
    if (shouldRenderQuotedTweetAsListRows) {
        spec.media = null
    } else if (viewMode === 'list' && spec.media == null) {
        spec.media = socialListMedia
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describeSocialPostTextBody({
        entityType: socialEntity.type,
        viewMode,
        text: getSocialPostDisplayText(socialEntity),
        snippets,
        chunkMatches: previewChunkMatches,
        collapsedTextLines: spec.collapsedTextLines!,
    })
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
        listMetadataTags,
    }) =>
        shouldRenderQuotedTweetAsListRows ? (
            <div
                data-testid="twitter-list-tweet-rows"
                className={cn('w-full min-w-0 flex flex-col gap-1')}
            >
                <div
                    data-testid="twitter-list-root-tweet-row"
                    className={tweetRow}
                >
                    <div
                        data-testid="twitter-list-root-tweet-media"
                        className={cn('contents')}
                    >
                        {
                            <ResultCardMediaSlot
                                viewMode="list"
                                className="m-1"
                            >
                                {socialListMedia}
                            </ResultCardMediaSlot>
                        }
                    </div>
                    {
                        <div
                            data-testid="twitter-list-root-tweet-text"
                            className={cn(
                                "w-full min-w-0 flex flex-col [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:m-4",
                                cn(
                                    "flex-auto self-stretch justify-center [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:justify-start",
                                    undefined,
                                ),
                            )}
                        >
                            {
                                <SocialContent
                                    entity={socialEntity}
                                    showAuthorImageLoading={
                                        shouldShowPendingAuthorImageLoading
                                    }
                                    query={query}
                                    platformIcon={
                                        isTwitter
                                            ? 'xLogo'
                                            : isReddit
                                              ? 'reddit'
                                              : isFacebook
                                                ? 'facebook'
                                                : GlobeIcon
                                    }
                                    snippets={snippets}
                                    chunkMatches={previewChunkMatches}
                                    viewMode={viewMode}
                                    isCompact={isCompact}
                                    textBodyRef={textBodyRef}
                                    isTextBodyClamped={isTextBodyClamped}
                                    collapsedTextLines={collapsedTextLines}
                                    listMetadataTags={listMetadataTags}
                                    bgModules={bgModules}
                                    searchResultDateFormat={
                                        searchResultDateFormat
                                    }
                                    runtimeConfig={runtimeConfig}
                                />
                            }
                        </div>
                    }
                </div>
                <Separator />
                {quotedTweetContentId != null && (
                    <ResultCardReferenceContent
                        referenceId={quotedTweetContentId}
                        expectedType="twitter"
                        quotedContentLoad={params.quotedContentLoad}
                        entity={resolveEntityFromCache(
                            contentEntitiesById,
                            quotedTweetContentId,
                        )}
                    >
                        {(reference) => getQuotedPreview(reference, isCompact)}
                    </ResultCardReferenceContent>
                )}
            </div>
        ) : (
            <SocialContent
                entity={socialEntity}
                showAuthorImageLoading={shouldShowPendingAuthorImageLoading}
                isStreamingImport={params.isStreamingImport}
                query={query}
                platformIcon={
                    isTwitter
                        ? 'xLogo'
                        : isReddit
                          ? 'reddit'
                          : isFacebook
                            ? 'facebook'
                            : GlobeIcon
                }
                snippets={snippets}
                chunkMatches={previewChunkMatches}
                viewMode={viewMode}
                isCompact={isCompact}
                textBodyRef={textBodyRef}
                isTextBodyClamped={isTextBodyClamped}
                collapsedTextLines={collapsedTextLines}
                listMetadataTags={listMetadataTags}
                bgModules={bgModules}
                searchResultDateFormat={searchResultDateFormat}
                runtimeConfig={runtimeConfig}
            />
        )
    return spec
}

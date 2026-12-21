import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type { ResultCardViewMode } from '../result-cards/logic'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type ReactNode } from 'react'
import { type SearchResultDateFormatConfig } from '@app/common/features/users/types'
import { ResultCardFrame } from '@/features/ui-components/ui/result-card-frame'
import { LoadingRowSkeleton } from '../result-cards/loading-row-skeleton'
import { ResultCardMediaSlot } from '../result-cards/media-slot'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { mapSharedContentIdDeterministicSync } from '@app/common/features/page-interactions/id-policy'
import {
    ContentEntity,
    LinkedInContentEntity,
} from '@app/common/features/page-interactions/types'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import {
    getGlobalImageAssetPath,
    getPublicAssetUrl,
    getPublicImageUrl,
} from '@/utils/image-url'
import { useContext } from 'react'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { extractSnippetsFromChunkMatches } from '../../utils'
import { SearchResultEntity, SearchSnippet } from '../search-container/logic'
import { SHRUNK_TEXT_LINES_WITH_MEDIA } from '../result-cards/constants'
import { resolveEntityFromCache } from '../result-cards/logic'
import { ResultCardReferenceContent } from '../result-cards/search-result-details'
import { HighlightedText } from '../result-cards/utils'
import { PlainTextContent } from '../result-cards/utils/plain-text-content'
import { describeLinkedInPostTextBodyForView } from './list-text-body-layouts'
import {
    formatDateTime,
    formatSearchResultDate,
} from '../result-cards/utils/format-search-result-date'
import {
    buildSocialMediaPreviewItems,
    QuotedTweetExpansionContext,
    SocialMediaPreviewGrid,
} from '../result-cards/utils/top-level-helpers'
import { RowMediaPlaceholder } from './annotation'
import { ImageWithLoading } from './image'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import { SocialAuthorHeader } from './social-author-header'
export {
    LinkedInProfileContent,
    renderLinkedInProfileResultCardContent,
} from './linkedin-profile'
const MAX_VISIBLE_MATCH_SNIPPETS = 3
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
                    'wrap-anywhere break-words',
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
                        'wrap-anywhere break-words',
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
const isTimestampSearchSnippet = (
    snippet: SearchSnippet,
): snippet is {
    text: string
    offset: number
} => typeof snippet !== 'string'
const getLinkedInStoredAuthorAvatarUrl = (
    authorHandle: string | undefined,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined => {
    const normalizedHandle = normalizeSocialAccountHandle(authorHandle)
    return normalizedHandle
        ? getPublicAssetUrl(
              {
                  path: `images/avatars/linkedin/${normalizedHandle}`,
              },
              runtimeConfig,
          )
        : undefined
}
const getLinkedInStoredProfileAvatarUrl = (
    profileContentEntityId: string | undefined,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined =>
    profileContentEntityId
        ? getPublicAssetUrl(
              {
                  path: `images/avatars/linkedin-profile/${profileContentEntityId}`,
              },
              runtimeConfig,
          )
        : undefined
const getLinkedInProfileExternalId = (
    entity: Pick<
        LinkedInContentEntity,
        'author_url' | 'author_id' | 'author_handle'
    >,
): string | undefined =>
    entity.author_url?.trim() ||
    entity.author_id?.trim() ||
    entity.author_handle?.trim() ||
    undefined
const getLinkedInProfileContentEntityId = (
    entity: Pick<
        LinkedInContentEntity,
        'author_url' | 'author_id' | 'author_handle'
    >,
): string | undefined => {
    const externalId = getLinkedInProfileExternalId(entity)
    if (!externalId) {
        return undefined
    }
    try {
        return mapSharedContentIdDeterministicSync({
            type: 'linkedinProfile',
            externalId,
        })
    } catch {
        return undefined
    }
}
const getLinkedInPostProfileAvatarUrl = (
    entity: LinkedInContentEntity,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined =>
    getLinkedInStoredProfileAvatarUrl(
        getLinkedInProfileContentEntityId(entity),
        runtimeConfig,
    )
const getLinkedInMediaUrl = (
    assetId: string,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string =>
    getPublicAssetUrl(
        {
            path: getGlobalImageAssetPath(assetId),
        },
        runtimeConfig,
    )
const getLinkedInQuotePostContentId = (
    entity: LinkedInContentEntity,
): string | undefined => {
    const quotePostContentId = entity.quote_post?.trim()
    return quotePostContentId ? quotePostContentId : undefined
}
const STABLE_LINKEDIN_QUOTE_NOOP = () => {}
type ShrinkableTextBodyRenderProps = {
    textBodyRef?: React.Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}
export const LinkedInContent = ({
    entity,
    query = '',
    snippets = [],
    chunkMatches,
    shouldResolveImages,
    viewMode,
    searchResultDateFormat,
    isCompact = false,
    bgModules,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    runtimeConfig,
}: {
    entity: LinkedInContentEntity
    query?: string
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    shouldResolveImages?: boolean
    viewMode?: ResultCardViewMode
    searchResultDateFormat?: SearchResultDateFormatConfig
    isCompact?: boolean
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
} & ShrinkableTextBodyRenderProps) => {
    const matchDescriptions = renderMatchSnippetDescriptions({
        snippets,
        query,
        chunkMatches,
        shouldShrink: isCompact,
    })
    const authorName =
        entity.author_name?.trim() || entity.author_handle?.trim() || 'LinkedIn'
    const authorHandle = entity.author_handle?.trim()
    const publishedAt =
        typeof entity.published_at === 'number' &&
        Number.isFinite(entity.published_at)
            ? entity.published_at
            : undefined
    const formattedPublishedDate =
        publishedAt != null
            ? formatSearchResultDate(publishedAt, searchResultDateFormat)
            : undefined
    const storedAuthorAvatarUrl = getLinkedInStoredAuthorAvatarUrl(
        authorHandle,
        runtimeConfig,
    )
    const storedProfileAvatarUrl = getLinkedInPostProfileAvatarUrl(
        entity,
        runtimeConfig,
    )
    const authorImageUrls = [
        storedAuthorAvatarUrl,
        storedProfileAvatarUrl,
        entity.author_avatar_url,
    ].filter(
        (url, index, urls): url is string =>
            !!url && urls.indexOf(url) === index,
    )
    return (
        <>
            <SocialAuthorHeader
                authorImageUrl={authorImageUrls[0]}
                authorImageFallbackUrl={authorImageUrls[1]}
                authorImageFallbackUrls={authorImageUrls.slice(2)}
                authorName={authorName}
                authorHandle={authorHandle}
                metadataParts={[authorHandle, formattedPublishedDate]}
                platformIcon="linkedin"
                showAvatarPlatformBadge={false}
                query={query}
                shouldResolveImages={shouldResolveImages}
                viewMode={viewMode}
                bgModules={bgModules}
            />
            <div className="result-card-text-section">
                {matchDescriptions ? (
                    <div
                        className={cn(
                            'min-w-0',
                            isTextBodyClamped === true &&
                                collapsedTextLines != null &&
                                'line-clamp-(--shrinkable-text-body-10) max-h-(--shrinkable-text-max-height) text-ellipsis',
                        )}
                        style={
                            {
                                '--shrinkable-text-body-10': collapsedTextLines,
                                '--shrinkable-text-max-height':
                                    collapsedTextLines != null
                                        ? `calc(${collapsedTextLines} * 1.7em + 0.35em)`
                                        : undefined,
                            } as React.CSSProperties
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
                ) : entity.text ? (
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
                        )}
                        style={
                            {
                                '--shrinkable-text-body-10': collapsedTextLines,
                                '--shrinkable-text-max-height':
                                    collapsedTextLines != null
                                        ? `calc(${collapsedTextLines} * 1.7em + 0.35em)`
                                        : undefined,
                            } as React.CSSProperties
                        }
                        ref={textBodyRef}
                        data-testid="shrinkable-text-body"
                        data-is-clamped={
                            isTextBodyClamped === true ? 'true' : undefined
                        }
                        data-line-clamp={collapsedTextLines?.toString()}
                    >
                        {
                            <div
                                className={cn(
                                    'text-base text-muted-foreground block overflow-visible',
                                    'wrap-anywhere break-words',
                                    cn(
                                        isCompact === false &&
                                            'block overflow-visible',
                                    ),
                                )}
                                data-result-card-description="true"
                            >
                                {
                                    <PlainTextContent
                                        text={entity.text}
                                        query={query}
                                    />
                                }
                            </div>
                        }
                    </div>
                ) : null}
            </div>
        </>
    )
}
const QuotedLinkedInPostCard = ({
    entity,
    query,
    shouldResolveImages,
    media,
    runtimeConfig,
    NestedResultCard,
    ...cardDataProps
}: {
    entity: LinkedInContentEntity
    query: string
    shouldResolveImages?: boolean
    media: React.ReactNode
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
    NestedResultCard: ContentTypeRenderParams['NestedResultCard']
} & ContentTypeRenderParams['cardDataProps']) => {
    const expansionLogic = useContext(QuotedTweetExpansionContext)
    const { shouldExpandQuotedTweet } = useLogicState(expansionLogic)
    return (
        <div data-testid="linkedin-quoted-post-card">
            <NestedResultCard
                key={shouldExpandQuotedTweet ? 'expanded' : 'collapsed'}
                {...cardDataProps}
                entity={entity as SearchResultEntity}
                onClick={STABLE_LINKEDIN_QUOTE_NOOP}
                disableActions
                hideMetadataFooter
                alignContentToStart
                disableClickToExpand
                disableExpandControls
                forceExpanded={shouldExpandQuotedTweet}
                forceShrinkable
                shrinkMode="text-body"
                collapsedTextLines={SHRUNK_TEXT_LINES_WITH_MEDIA}
                shrinkMeasurementKey={[
                    entity.id,
                    'quoted-linkedin',
                    entity.updated_at ?? '',
                    query.trim(),
                ].join('|')}
                media={shouldExpandQuotedTweet ? media : null}
            >
                {({
                    isCompact,
                    textBodyRef,
                    isTextBodyClamped,
                    collapsedTextLines,
                }) => (
                    <LinkedInContent
                        entity={entity}
                        query={query}
                        shouldResolveImages={shouldResolveImages}
                        isCompact={isCompact}
                        bgModules={cardDataProps.bgModules}
                        searchResultDateFormat={
                            cardDataProps.searchResultDateFormat
                        }
                        textBodyRef={textBodyRef}
                        isTextBodyClamped={isTextBodyClamped}
                        collapsedTextLines={collapsedTextLines}
                        runtimeConfig={runtimeConfig}
                    />
                )}
            </NestedResultCard>
        </div>
    )
}
export const renderLinkedInResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const linkedinEntity = params.entity as LinkedInContentEntity
    const userId = (params.props.userId as string) || params.currentUserId
    const downloadUrl = userId
        ? getPublicImageUrl(
              {
                  userId,
                  imageId: linkedinEntity.id,
              },
              params.runtimeConfig,
          )
        : undefined
    const linkedInPreviewItems = buildSocialMediaPreviewItems({
        mediaEntries: Array.isArray(linkedinEntity.media)
            ? linkedinEntity.media
            : [],
        getAssetUrl: (assetId) =>
            getLinkedInMediaUrl(assetId, params.runtimeConfig),
        preferStoredAssets: true,
    })
    const rootLinkedInMediaPreview =
        linkedInPreviewItems.length > 0 ? (
            <SocialMediaPreviewGrid
                items={linkedInPreviewItems}
                matchedMediaIndices={params.matchedMediaIndices}
                bgModules={params.bgModules}
            />
        ) : downloadUrl ? (
            <ImageWithLoading
                src={downloadUrl}
                frameHeight="200px"
                $contentId={linkedinEntity.id}
                $isMatched={params.hasImageBackedMatch}
                bgModules={params.bgModules}
            />
        ) : null
    const quotedPostContentId = getLinkedInQuotePostContentId(linkedinEntity)
    const shouldRenderQuotedPostBlock = quotedPostContentId != null
    const linkedInMediaPreview = shouldRenderQuotedPostBlock
        ? null
        : rootLinkedInMediaPreview
    const getQuotedPreview = (
        reference: ContentEntity | null | undefined,
        isCompact: boolean,
    ) => {
        const resolvedQuotedPost =
            reference?.type === 'linkedin'
                ? (reference as LinkedInContentEntity)
                : undefined
        const quotedPostPreviewItems = resolvedQuotedPost
            ? buildSocialMediaPreviewItems({
                  mediaEntries: Array.isArray(resolvedQuotedPost.media)
                      ? resolvedQuotedPost.media
                      : [],
                  getAssetUrl: (assetId) =>
                      getLinkedInMediaUrl(assetId, params.runtimeConfig),
                  preferStoredAssets: true,
              })
            : []
        const quotedPostPreviewGrid =
            quotedPostPreviewItems.length > 0 ? (
                <SocialMediaPreviewGrid
                    items={quotedPostPreviewItems}
                    matchedMediaIndices={new Set()}
                    bgModules={params.bgModules}
                />
            ) : null
        const quotedPostListMedia =
            quotedPostPreviewGrid ??
            (params.viewMode === 'list' && resolvedQuotedPost ? (
                <RowMediaPlaceholder entityType="linkedin" />
            ) : null)

        if (params.viewMode === 'list') {
            return resolvedQuotedPost ? (
                <div
                    data-testid="linkedin-list-quoted-post-row"
                    className={cn(
                        'w-full min-w-0 min-h-21 flex items-stretch',
                        'gap-3',
                        'box-border',
                        cn('p-0.5', 'bg-muted'),
                    )}
                >
                    <div
                        data-testid="linkedin-list-quoted-post-media"
                        className={cn('contents')}
                    >
                        {
                            <ResultCardMediaSlot
                                viewMode="list"
                                className="m-1"
                            >
                                {quotedPostListMedia ?? (
                                    <RowMediaPlaceholder entityType="linkedin" />
                                )}
                            </ResultCardMediaSlot>
                        }
                    </div>
                    {
                        <div
                            data-testid="linkedin-list-quoted-post-text"
                            className={cn(
                                "w-full min-w-0 flex flex-col [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:m-4",
                                cn(
                                    "flex-auto self-stretch justify-center [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:justify-start",
                                ),
                            )}
                        >
                            {
                                <LinkedInContent
                                    entity={resolvedQuotedPost}
                                    query={params.query}
                                    searchResultDateFormat={
                                        params.searchResultDateFormat
                                    }
                                    isCompact={isCompact}
                                    bgModules={params.bgModules}
                                    runtimeConfig={params.runtimeConfig}
                                />
                            }
                        </div>
                    }
                </div>
            ) : (
                <LoadingRowSkeleton
                    cardFrame={({
                        children,
                        className,
                        'data-testid': testId,
                    }) => (
                        <div
                            className={cn(
                                'w-full min-w-0 min-h-21 flex items-stretch gap-3 box-border p-0.5 bg-muted',
                                className,
                            )}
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
                    testId="linkedin-quoted-post-loading"
                    className={cn('w-full', undefined)}
                />
            )
        }
        return resolvedQuotedPost ? (
            <QuotedLinkedInPostCard
                {...params.cardDataProps}
                entity={resolvedQuotedPost}
                query={params.query}
                media={quotedPostPreviewGrid}
                runtimeConfig={params.runtimeConfig}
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
                viewMode={params.viewMode}
                testId="linkedin-quoted-post-loading"
                className={cn('aspect-video min-h-37.5 w-full', undefined)}
            />
        )
    }
    const quotedPostMedia =
        quotedPostContentId != null ? (
            <ResultCardReferenceContent
                referenceId={quotedPostContentId}
                expectedType="linkedin"
                quotedContentLoad={params.quotedContentLoad}
                entity={resolveEntityFromCache(
                    params.contentEntitiesById,
                    quotedPostContentId,
                )}
            >
                {(reference) => getQuotedPreview(reference, false)}
            </ResultCardReferenceContent>
        ) : null

    const shouldRenderQuotedPostAsListRows =
        params.viewMode === 'list' && shouldRenderQuotedPostBlock
    const spec: ContentTypeRenderSpec = {
        media:
            linkedInMediaPreview && quotedPostMedia ? (
                <div className={cn('flex flex-col gap-2')}>
                    {linkedInMediaPreview}
                    {quotedPostMedia}
                </div>
            ) : (
                (linkedInMediaPreview ?? quotedPostMedia)
            ),
        useOverlayCollapseControl: shouldRenderQuotedPostBlock,
    }
    if (shouldRenderQuotedPostAsListRows) {
        spec.wrapListContentColumn = false
        spec.suppressRowMediaPlaceholder = true
        spec.media = null
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describeLinkedInPostTextBodyForView({
        viewMode: params.viewMode,
        text: linkedinEntity.text,
        snippets: params.snippets,
        chunkMatches: params.previewChunkMatches,
    })
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
    }) =>
        shouldRenderQuotedPostAsListRows ? (
            <div
                data-testid="linkedin-list-post-rows"
                className={cn('w-full min-w-0 flex flex-col gap-1')}
            >
                <div
                    data-testid="linkedin-list-root-post-row"
                    className={cn(
                        'w-full min-w-0 min-h-21 flex items-stretch',
                        'gap-3',
                        'box-border',
                    )}
                >
                    <div
                        data-testid="linkedin-list-root-post-media"
                        className={cn('contents')}
                    >
                        {
                            <ResultCardMediaSlot
                                viewMode="list"
                                className="m-1"
                            >
                                {linkedInMediaPreview ?? (
                                    <RowMediaPlaceholder entityType="linkedin" />
                                )}
                            </ResultCardMediaSlot>
                        }
                    </div>
                    {
                        <div
                            data-testid="linkedin-list-root-post-text"
                            className={cn(
                                "w-full min-w-0 flex flex-col [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:m-4",
                                cn(
                                    "flex-auto self-stretch justify-center [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:justify-start",
                                ),
                            )}
                        >
                            {
                                <LinkedInContent
                                    entity={linkedinEntity}
                                    query={params.query}
                                    snippets={params.snippets}
                                    chunkMatches={params.previewChunkMatches}
                                    viewMode={params.viewMode}
                                    searchResultDateFormat={
                                        params.searchResultDateFormat
                                    }
                                    isCompact={isCompact}
                                    bgModules={params.bgModules}
                                    textBodyRef={textBodyRef}
                                    isTextBodyClamped={isTextBodyClamped}
                                    collapsedTextLines={collapsedTextLines}
                                    runtimeConfig={params.runtimeConfig}
                                />
                            }
                        </div>
                    }
                </div>
                {quotedPostContentId != null && (
                    <ResultCardReferenceContent
                        referenceId={quotedPostContentId}
                        expectedType="linkedin"
                        quotedContentLoad={params.quotedContentLoad}
                        entity={resolveEntityFromCache(
                            params.contentEntitiesById,
                            quotedPostContentId,
                        )}
                    >
                        {(reference) => getQuotedPreview(reference, isCompact)}
                    </ResultCardReferenceContent>
                )}
            </div>
        ) : (
            <LinkedInContent
                entity={linkedinEntity}
                query={params.query}
                snippets={params.snippets}
                chunkMatches={params.previewChunkMatches}
                viewMode={params.viewMode}
                searchResultDateFormat={params.searchResultDateFormat}
                isCompact={isCompact}
                bgModules={params.bgModules}
                textBodyRef={textBodyRef}
                isTextBodyClamped={isTextBodyClamped}
                collapsedTextLines={collapsedTextLines}
                runtimeConfig={params.runtimeConfig}
            />
        )
    return spec
}

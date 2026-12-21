import type { ResultCardViewMode } from '../result-cards/logic'
import { SearchResultEntity } from '../search-container/logic'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type ReactNode } from 'react'
import { TwitterProfileContentEntity } from '@app/common/features/page-interactions/types'
import { IconSource } from '@/features/icons/types'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { extractSnippetsFromChunkMatches } from '../../utils'
import { SearchSnippet } from '../search-container/logic'
import { HighlightedText } from '../result-cards/utils'
import { PlainTextContent } from '../result-cards/utils/plain-text-content'
import { CachedImage } from './image'
import { SocialAuthorHeader } from './social-author-header'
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
const isTimestampSearchSnippet = (
    snippet: SearchSnippet,
): snippet is {
    text: string
    offset: number
} => typeof snippet !== 'string'
type ShrinkableTextBodyRenderProps = {
    textBodyRef?: React.Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}
export const ProfileCardContent = ({
    isAuthorImageLoading = false,
    bannerUrl,
    bannerFallbackUrl,
    bannerFallbackUrls,
    hideBanner = false,
    avatarUrl,
    avatarFallbackUrl,
    avatarFallbackUrls,
    authorName,
    authorHandle,
    authorHandlePrefix = '',
    platformIcon,
    description,
    query = '',
    snippets = [],
    chunkMatches,
    shouldResolveImages,
    footerAction,
    urlMappings,
    displayLinksWithoutProtocol = false,
    autoLinkTwitterMentions = false,
    viewMode,
    isCompact = false,
    bgModules,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    listMetadataTags,
}: {
    isAuthorImageLoading?: boolean
    bannerUrl?: string
    bannerFallbackUrl?: string
    bannerFallbackUrls?: string[]
    hideBanner?: boolean
    avatarUrl?: string
    avatarFallbackUrl?: string
    avatarFallbackUrls?: string[]
    authorName: string
    authorHandle?: string
    authorHandlePrefix?: string
    platformIcon: IconSource
    description?: string
    query?: string
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    shouldResolveImages?: boolean
    footerAction?: React.ReactNode
    urlMappings?: TwitterProfileContentEntity['bio_links']
    displayLinksWithoutProtocol?: boolean
    autoLinkTwitterMentions?: boolean
    viewMode?: ResultCardViewMode
    isCompact?: boolean
    bgModules?: ExtUIContextType['bgModules']
    listMetadataTags?: React.ReactNode
} & ShrinkableTextBodyRenderProps) => {
    const matchDescriptions = renderMatchSnippetDescriptions({
        snippets,
        query,
        chunkMatches,
        shouldShrink: isCompact,
    })
    const normalizedBannerFallbackUrls = bannerFallbackUrls?.filter(
        (url): url is string => !!url,
    )
    const normalizedAvatarFallbackUrls = avatarFallbackUrls?.filter(
        (url): url is string => !!url,
    )
    const shouldRenderBanner = bannerUrl != null && !hideBanner
    const descriptionClampLines = viewMode === 'list' ? 1 : undefined
    return (
        <div
            className={cn(
                "[.result-card-frame[data-view-mode='list']_&]:flex [.result-card-frame[data-view-mode='list']_&]:items-center [.result-card-frame[data-view-mode='list']_&]:gap-3 [.result-card-frame[data-view-mode='list']_&]:w-full [.result-card-frame[data-view-mode='list']_&]:min-w-0",
            )}
        >
            {shouldRenderBanner ? (
                <CachedImage
                    src={bannerUrl}
                    fallbackSrc={bannerFallbackUrl}
                    fallbackSrcs={normalizedBannerFallbackUrls}
                    component="img"
                    shouldResolve={shouldResolveImages}
                    bgModules={bgModules}
                    unavailableFallback={<></>}
                    className="block w-full aspect-3/1 rounded-xl object-cover"
                />
            ) : null}
            <div
                className={cn(
                    "w-full min-w-0 max-w-full [.result-card-frame[data-view-mode='list']_&]:flex-auto",
                )}
            >
                <div className={cn(shouldRenderBanner && cn('mt-2'))}>
                    <SocialAuthorHeader
                        isAuthorImageLoading={isAuthorImageLoading}
                        authorImageUrl={avatarUrl}
                        authorImageFallbackUrl={avatarFallbackUrl}
                        authorImageFallbackUrls={normalizedAvatarFallbackUrls}
                        authorName={authorName}
                        authorHandle={authorHandle}
                        authorHandlePrefix={authorHandlePrefix}
                        platformIcon={platformIcon}
                        showAvatarPlatformBadge={false}
                        query={query}
                        shouldResolveImages={shouldResolveImages}
                        viewMode={viewMode}
                        listMetadataTags={listMetadataTags}
                        bgModules={bgModules}
                    />
                </div>
                <div className="result-card-text-section">
                    {matchDescriptions ? (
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
                                    '--shrinkable-text-body-10':
                                        collapsedTextLines,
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
                    ) : description ? (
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
                                    '--shrinkable-text-body-10':
                                        collapsedTextLines,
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
                                        false,
                                        cn('wrap-anywhere', 'break-words'),
                                        false,
                                        false,
                                        false,
                                        cn(
                                            isCompact === false &&
                                                'block overflow-visible',
                                            viewMode === 'list' &&
                                                "line-clamp-1 [.result-card-frame[data-result-card-expanded='true']_&]:line-clamp-none",
                                            descriptionClampLines != null &&
                                                'text-ellipsis',
                                        ),
                                    )}
                                    data-result-card-description="true"
                                >
                                    {
                                        <PlainTextContent
                                            text={description}
                                            query={query}
                                            urlMappings={urlMappings}
                                            displayLinksWithoutProtocol={
                                                displayLinksWithoutProtocol
                                            }
                                            autoLinkTwitterMentions={
                                                autoLinkTwitterMentions
                                            }
                                            clampLines={descriptionClampLines}
                                        />
                                    }
                                </div>
                            }
                        </div>
                    ) : null}
                    {footerAction ? (
                        <div className={cn('mt-4 w-full')}>{footerAction}</div>
                    ) : null}
                </div>
            </div>
        </div>
    )
}

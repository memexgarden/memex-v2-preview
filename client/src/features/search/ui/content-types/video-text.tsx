import { Button } from '@/features/core/ui/coss/button'
import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type { ResultCardViewMode } from '../result-cards/logic'
import { SearchResultEntity } from '../search-container/logic'
import type { CSSProperties, MouseEvent, ReactNode, Ref } from 'react'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { TiktokContentEntity } from '@app/common/features/page-interactions/types'
import { extractPrimaryTiktokVideoEntry } from '@app/common/features/tiktok/utils/media'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { getGlobalImageAssetPath, getPublicAssetUrl } from '@/utils/image-url'
import { extractSnippetsFromChunkMatches } from '../../utils'
import { SearchSnippet } from '../search-container/logic'
import { HighlightedText } from '../result-cards/utils'
import { formatDateTime } from '../result-cards/utils/format-search-result-date'
import {
    buildSocialMediaPreviewItems,
    SocialMediaPreviewGrid,
} from '../result-cards/utils/top-level-helpers'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import { describeVideoTextBodyForView } from './list-text-body-layouts'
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
    textBodyRef?: Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}
export const VideoTextContent = ({
    title,
    description,
    snippets = [],
    query = '',
    isCompact = false,
    chunkMatches,
    onSegmentClick,
    viewMode,
    listMetadataTags,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
}: {
    title?: string
    description?: string
    snippets?: SearchSnippet[]
    query?: string
    isCompact?: boolean
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    onSegmentClick?: (offset: number) => void
    viewMode?: ResultCardViewMode
    listMetadataTags?: ReactNode
} & ShrinkableTextBodyRenderProps) => {
    const displaySnippets = mergeSnippetTimestampsFromChunkMatches({
        snippets,
        chunkMatches,
    })
    const timestampSnippets = displaySnippets
        .filter(isTimestampSearchSnippet)
        .slice(0, MAX_VISIBLE_MATCH_SNIPPETS)
    const textSnippets = displaySnippets.filter(
        (snippet): snippet is string => typeof snippet === 'string',
    )
    const textMatchDescriptions = renderMatchSnippetDescriptions({
        snippets: textSnippets,
        query,
        chunkMatches,
        shouldShrink: isCompact,
    })
    return (
        <div
            data-video-text-container="true"
            className="result-card-text-section"
        >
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
            {timestampSnippets.length > 0 ? (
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
                        } as CSSProperties
                    }
                    ref={textBodyRef}
                    data-testid="shrinkable-text-body"
                    data-is-clamped={
                        isTextBodyClamped === true ? 'true' : undefined
                    }
                    data-line-clamp={collapsedTextLines?.toString()}
                >
                    {viewMode === 'list' && listMetadataTags ? (
                        <span
                            data-testid="list-body-tags"
                            className={cn(
                                'flex items-center min-w-0 max-w-1/2 result-card-video-tags',
                            )}
                        >
                            {listMetadataTags}
                        </span>
                    ) : null}
                    {timestampSnippets.map((snippet, i) => (
                        <div
                            key={i}
                            data-video-snippet="true"
                            data-match-snippet-preview={
                                i === 0 ? 'true' : undefined
                            }
                            className={cn(
                                'flex items-start min-w-0 gap-2 text-base text-muted-foreground py-2 px-3 bg-card not-last:mb-3',
                            )}
                        >
                            {
                                <Button
                                    type="button"
                                    onClick={
                                        onSegmentClick
                                            ? (e: MouseEvent) => {
                                                  e.stopPropagation()
                                                  onSegmentClick(snippet.offset)
                                              }
                                            : undefined
                                    }
                                    variant="ghost"
                                    size="sm"
                                    className={cn(
                                        'static w-auto min-w-0 whitespace-normal inline-flex items-center justify-center cursor-pointer shrink-0 mt-1',
                                    )}
                                >
                                    {formatSecondsToHHMMSS(snippet.offset)}
                                </Button>
                            }
                            <span className={cn('min-w-0 flex-1')}>
                                <span
                                    data-video-snippet-text="true"
                                    className={cn(
                                        'block whitespace-pre-line',
                                        cn('wrap-anywhere', 'break-words'),
                                    )}
                                >
                                    <HighlightedText
                                        text={snippet.text}
                                        query={query}
                                    />
                                </span>
                            </span>
                        </div>
                    ))}
                </div>
            ) : textMatchDescriptions ? (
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
                        } as CSSProperties
                    }
                    ref={textBodyRef}
                    data-testid="shrinkable-text-body"
                    data-is-clamped={
                        isTextBodyClamped === true ? 'true' : undefined
                    }
                    data-line-clamp={collapsedTextLines?.toString()}
                >
                    {viewMode === 'list' && listMetadataTags ? (
                        <span
                            data-testid="list-body-tags"
                            className={cn(
                                'flex items-center min-w-0 max-w-1/2 result-card-video-tags',
                            )}
                        >
                            {listMetadataTags}
                        </span>
                    ) : null}
                    {textMatchDescriptions}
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
                    {
                        <div
                            data-video-description="true"
                            className={cn(
                                'text-base text-muted-foreground block overflow-visible',
                                cn('wrap-anywhere', 'break-words'),
                                cn(
                                    viewMode === 'list' &&
                                        "line-clamp-1 [.result-card-frame[data-result-card-expanded='true']_&]:line-clamp-none",
                                    isCompact === false &&
                                        'block overflow-visible',
                                ),
                            )}
                            data-result-card-description="true"
                        >
                            {viewMode === 'list' && listMetadataTags ? (
                                <span
                                    data-testid="list-body-tags"
                                    className={cn(
                                        'flex items-center min-w-0 max-w-1/2 result-card-video-tags',
                                    )}
                                >
                                    {listMetadataTags}
                                </span>
                            ) : null}
                            <span
                                className={cn(
                                    'whitespace-pre-line',
                                    cn('wrap-anywhere', 'break-words'),
                                )}
                                key={1}
                            >
                                <HighlightedText
                                    text={description}
                                    query={query}
                                />
                            </span>
                        </div>
                    }
                </div>
            ) : null}
        </div>
    )
}
export const renderTiktokResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const {
        bgModules,
        entity,
        matchedMediaIndices,
        query,
        shouldShowPendingAuthorImageLoading,
        snippets,
        previewChunkMatches,
        runtimeConfig,
        viewMode,
    } = params
    const tiktokEntity = entity as TiktokContentEntity
    const author = tiktokEntity.author
    const pendingSearchEntryTitle = (
        tiktokEntity as TiktokContentEntity & {
            title?: string
        }
    ).title
    const videoEntry = extractPrimaryTiktokVideoEntry(tiktokEntity)
    const previewItems = buildSocialMediaPreviewItems({
        mediaEntries: videoEntry ? [videoEntry] : [],
        getAssetUrl: (assetId) =>
            getPublicAssetUrl(
                {
                    path: getGlobalImageAssetPath(assetId),
                },
                runtimeConfig,
            ),
    })
    const avatarSource = author?.avatarImg ?? author?.avatarMedium
    const avatarUrl = avatarSource
        ? avatarSource.startsWith('http')
            ? avatarSource
            : getPublicAssetUrl(
                  {
                      path: avatarSource,
                  },
                  runtimeConfig,
              )
        : undefined
    const spec: ContentTypeRenderSpec = {
        actionsPosition: 'top-right',
        tooltip:
            params.initialTooltip ||
            `Saved ${formatDateTime(tiktokEntity.created_at)}`,
        media:
            previewItems.length > 0 ? (
                <SocialMediaPreviewGrid
                    items={previewItems}
                    alt={tiktokEntity.description || 'TikTok cover'}
                    matchedMediaIndices={matchedMediaIndices}
                    bgModules={bgModules}
                />
            ) : null,
    }
    applyAdaptiveTextBodyShrink(spec, params)
    const tiktokDescription =
        tiktokEntity.description ||
        videoEntry?.thumbnail?.description ||
        'TikTok video'
    spec.pretextTextBody = describeVideoTextBodyForView({
        viewMode,
        description: tiktokDescription,
        snippets,
        chunkMatches: previewChunkMatches,
    })
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
    }) => (
        <>
            <SocialAuthorHeader
                isAuthorImageLoading={
                    shouldShowPendingAuthorImageLoading ||
                    (params.isStreamingImport === true && !avatarUrl)
                }
                authorImageUrl={avatarUrl}
                authorName={
                    author?.nickname || author?.uniqueId || 'TikTok video'
                }
                authorHandle={author?.uniqueId}
                authorHandlePrefix="@"
                platformIcon="tiktokLogo"
                query={query}
                viewMode={viewMode}
                bgModules={bgModules}
            />
            <VideoTextContent
                title={pendingSearchEntryTitle}
                description={tiktokDescription}
                snippets={snippets}
                query={query}
                isCompact={isCompact}
                textBodyRef={textBodyRef}
                isTextBodyClamped={isTextBodyClamped}
                collapsedTextLines={collapsedTextLines}
                chunkMatches={previewChunkMatches}
                viewMode={viewMode}
            />
        </>
    )
    return spec
}

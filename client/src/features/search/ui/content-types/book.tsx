import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import { type CachedImageSourceMode } from './image'
import type { ResultCardViewMode } from '../result-cards/logic'
import { type BookTitleSectionVisibility } from '../result-cards/constants'
import { SearchResultEntity } from '../search-container/logic'
import { type ReactNode } from 'react'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useMediaQuery } from '@/features/core/ui/coss/use-media-query'
import {
    AudiobookContentEntity,
    BookContentEntity,
} from '@app/common/features/page-interactions/types'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import {
    getMemexPublicAssetPathFromUrl,
    getPublicAssetUrl,
} from '@/utils/image-url'
import { extractSnippetsFromChunkMatches } from '../../utils'
import { SearchSnippet } from '../search-container/logic'
import { HighlightedText } from '../result-cards/utils'
import { CachedImage } from './image'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import { BookOpenIcon } from '@/features/icons'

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
const getBookCoverAssetPathFromUrl = (
    url: URL,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | null => {
    const assetPath = getMemexPublicAssetPathFromUrl(url, runtimeConfig)
    return assetPath?.startsWith('images/books/') ? assetPath : null
}
const normalizeBookCoverUrl = (
    coverUrl: string | undefined,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined => {
    const trimmedCoverUrl = coverUrl?.trim()
    if (!trimmedCoverUrl) {
        return undefined
    }
    if (
        trimmedCoverUrl.startsWith('/images/books/') ||
        trimmedCoverUrl.startsWith('images/books/')
    ) {
        return getPublicAssetUrl(
            {
                path: trimmedCoverUrl,
            },
            runtimeConfig,
        )
    }
    try {
        const assetPath = getBookCoverAssetPathFromUrl(
            new URL(trimmedCoverUrl),
            runtimeConfig,
        )
        if (assetPath) {
            return getPublicAssetUrl(
                {
                    path: assetPath,
                },
                runtimeConfig,
            )
        }
    } catch {
        return trimmedCoverUrl
    }
    return trimmedCoverUrl
}
export const BookContent = ({
    entity,
    snippets = [],
    chunkMatches,
    query = '',
    viewMode,
    titleSectionVisibility = 'hover',
    coverImageSourceMode = 'resolved',
    isCompact = false,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    runtimeConfig,
}: {
    entity: BookContentEntity | AudiobookContentEntity
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    query?: string
    viewMode?: ResultCardViewMode
    titleSectionVisibility?: BookTitleSectionVisibility
    coverImageSourceMode?: CachedImageSourceMode
    isCompact?: boolean
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
} & ShrinkableTextBodyRenderProps) => {
    const supportsHover = useMediaQuery('(hover: hover) and (pointer: fine)')
    const matchDescriptions = renderMatchSnippetDescriptions({
        snippets,
        query,
        chunkMatches,
        shouldShrink: isCompact,
    })
    const authors = Array.isArray(entity.authors)
        ? entity.authors
              .map((author) => author.trim())
              .filter((author) => author.length > 0)
              .join(', ')
        : ''
    const publishedYear =
        typeof entity.published_at === 'number' &&
        Number.isFinite(entity.published_at)
            ? String(new Date(entity.published_at).getUTCFullYear())
            : null
    const authorLine =
        authors.length > 0 ? (
            <div
                data-testid="book-metadata-subtitle"
                className={cn('flex items-center gap-1.5 min-w-0')}
            >
                <span className={cn('line-clamp-1 flex-initial min-w-0')}>
                    <HighlightedText text={authors} query={query} />
                </span>
                {publishedYear != null && (
                    <Badge className={cn('shrink-0', undefined)}>
                        {publishedYear}
                    </Badge>
                )}
            </div>
        ) : publishedYear != null ? (
            <div
                data-testid="book-metadata-subtitle"
                className={cn('flex items-center gap-1.5 min-w-0')}
            >
                {
                    <Badge className={cn('shrink-0', undefined)}>
                        {publishedYear}
                    </Badge>
                }
            </div>
        ) : null
    const description = entity.description?.trim() ?? ''
    const previewContent =
        matchDescriptions ??
        (description.length > 0 ? (
            <div
                className={cn(
                    'text-base text-muted-foreground block overflow-visible',
                    false,
                    cn('wrap-anywhere', 'break-words'),
                    false,
                    false,
                    false,
                    cn(
                        viewMode === 'list' &&
                            "line-clamp-1 [.result-card-frame[data-result-card-expanded='true']_&]:line-clamp-none",
                        isCompact === false && 'block overflow-visible',
                    ),
                )}
                data-result-card-description="true"
            >
                {<HighlightedText text={description} query={query} />}
            </div>
        ) : null)
    const coverUrl = normalizeBookCoverUrl(entity.cover_url, runtimeConfig)
    return (
        <div className={cn('h-full min-h-57.5')}>
            <div
                className={cn(
                    'relative grid grid-cols-1 min-h-57.5 h-full overflow-hidden @sm:grid-cols-3 @sm:min-h-47',
                )}
            >
                <div className={cn('relative min-w-0 min-h-0')}>
                    {coverUrl != null && coverUrl.length > 0 ? (
                        <div
                            aria-hidden={false}
                            className={cn(
                                'w-full h-full min-h-57.5 overflow-hidden bg-card @sm:min-h-47',
                            )}
                        >
                            <CachedImage
                                src={coverUrl}
                                component="img"
                                sourceMode={coverImageSourceMode}
                                alt={
                                    entity.title
                                        ? `${entity.title} cover`
                                        : 'Book cover'
                                }
                                className="w-full h-full block object-cover"
                            />
                        </div>
                    ) : (
                        <div
                            className={cn(
                                'w-full h-full min-h-57.5 overflow-hidden bg-card @sm:min-h-47',
                                cn(
                                    'flex items-center justify-center bg-muted',
                                    undefined,
                                ),
                            )}
                        >
                            {<BookOpenIcon size="26px" className="shrink-0" />}
                        </div>
                    )}
                </div>
                <div
                    className={cn(
                        'hidden min-w-0 @sm:col-span-2 @sm:flex @sm:flex-col @sm:gap-2',
                    )}
                >
                    {
                        <div
                            data-result-card-mobile-action-target="true"
                            className={cn(
                                'text-base text-foreground min-w-0 line-clamp-3 w-full flex-initial whitespace-normal',
                            )}
                        >
                            {
                                <HighlightedText
                                    text={
                                        entity.title ||
                                        (entity.type === 'audiobook'
                                            ? 'Audiobook'
                                            : 'Book')
                                    }
                                    query={query}
                                />
                            }
                        </div>
                    }
                    {authorLine}
                    {previewContent != null && (
                        <div className={cn('block min-w-0')}>
                            {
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
                                        isTextBodyClamped === true
                                            ? 'true'
                                            : undefined
                                    }
                                    data-line-clamp={collapsedTextLines?.toString()}
                                >
                                    {previewContent}
                                </div>
                            }
                        </div>
                    )}
                </div>
                <div
                    className={cn(
                        'absolute inset-x-0 bottom-0 min-h-1/3 box-border flex flex-col justify-end gap-0.5',
                        'z-2',
                        '@sm:hidden',
                        titleSectionVisibility === 'hover' &&
                            supportsHover &&
                            'invisible group-hover/result-card:visible group-focus-within/result-card:visible',
                    )}
                >
                    {
                        <div
                            data-result-card-mobile-action-target="true"
                            className={cn(
                                'text-base text-foreground min-w-0 line-clamp-3 w-full flex-initial whitespace-normal',
                            )}
                        >
                            {
                                <HighlightedText
                                    text={
                                        entity.title ||
                                        (entity.type === 'audiobook'
                                            ? 'Audiobook'
                                            : 'Book')
                                    }
                                    query={query}
                                />
                            }
                        </div>
                    }
                    {authorLine}
                </div>
            </div>
        </div>
    )
}
export const renderBookResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const spec: ContentTypeRenderSpec = {
        forceOverlayMetadataFooter: true,
    }
    applyAdaptiveTextBodyShrink(spec, params)
    // The text body sits in a column that only a container of 360 px or
    // more shows; no ancestor is a size container, so it never shows.
    spec.pretextTextBody = { kind: 'never-clamped' }
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
    }) => (
        <BookContent
            entity={params.entity as BookContentEntity | AudiobookContentEntity}
            snippets={params.snippets}
            chunkMatches={params.previewChunkMatches}
            query={params.query}
            viewMode={params.viewMode}
            isCompact={isCompact}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
            titleSectionVisibility={params.bookTitleSectionVisibility}
            coverImageSourceMode={params.bookCoverImageSourceMode}
            runtimeConfig={params.runtimeConfig}
        />
    )
    return spec
}

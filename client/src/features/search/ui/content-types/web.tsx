import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type { ResultCardViewMode } from '../result-cards/logic'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type ReactNode } from 'react'
import { type SearchResultDateFormatConfig } from '@app/common/features/users/types'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import Icon from '@/features/icons/icon'
import {
    PageEntity,
    SubstackPostEntity,
} from '@app/common/features/page-interactions/types'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { getGlobalImageAssetPath, getPublicAssetUrl } from '@/utils/image-url'
import {
    extractSnippetsFromChunkMatches,
    FAVICON_IMAGE_CACHE_TTL_MS,
    getFaviconCandidateSources,
} from '../../utils'
import { SearchResultEntity, SearchSnippet } from '../search-container/logic'
import { HighlightedText } from '../result-cards/utils'
import { formatSearchResultDate } from '../result-cards/utils/format-search-result-date'
import { getStoredWebPreviewAssetContentId } from '../result-cards/utils/top-level-helpers'
import { CachedImage, ImageWithLoading } from './image'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import {
    ResultCardDescriptionSkeleton,
    ResultCardMediaSkeleton,
    ResultCardTitleSkeleton,
} from './result-card-skeletons'
import { describePlainTextBodyForView } from './list-text-body-layouts'
import { GlobeIcon } from '@/features/icons'

const trimNonEmptyString = (value?: string | null): string | undefined => {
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
type WebLikeEntity = PageEntity | SubstackPostEntity
export const ResultCardTitleRow = ({
    icon,
    viewMode,
    children,
}: {
    icon?: ReactNode
    viewMode?: ResultCardViewMode
    children: ReactNode
}) => (
    <div
        data-result-card-mobile-action-target="true"
        className={cn(
            'flex items-center gap-3 min-w-0 shrink-0',
            viewMode === 'list' ? 'mr-24 mb-1.5' : 'mb-2',
        )}
    >
        {icon}
        <div
            data-result-card-mobile-action-target="true"
            className={cn(
                'text-base leading-none font-medium text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0',
            )}
        >
            {children}
        </div>
    </div>
)
export const WebContent = ({
    entity,
    snippets = [],
    chunkMatches,
    query = '',
    shouldResolveImages,
    viewMode,
    isCompact = false,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    listMetadataTags,
    bgModules,
    searchResultDateFormat,
    runtimeConfig,
    isStreamingImport = false,
}: {
    entity: WebLikeEntity
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    query?: string
    shouldResolveImages?: boolean
    viewMode?: ResultCardViewMode
    isCompact?: boolean
    listMetadataTags?: React.ReactNode
    bgModules?: ExtUIContextType['bgModules']
    searchResultDateFormat?: SearchResultDateFormatConfig
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
    isStreamingImport?: boolean
} & ShrinkableTextBodyRenderProps) => {
    const faviconCandidates = getFaviconCandidateSources(entity, runtimeConfig)
    const hasFavicon =
        faviconCandidates.src || faviconCandidates.fallbackSrcs.length > 0
    const showFaviconSkeleton =
        isStreamingImport && !trimNonEmptyString(entity.favicon_url)
    const trimmedTitle = trimNonEmptyString(entity.title)
    const showTitleSkeleton =
        isStreamingImport &&
        (!trimmedTitle || trimmedTitle === trimNonEmptyString(entity.url))
    const displayDomain = getDisplayHost(entity.url)
    const displayAuthor = trimNonEmptyString(entity.author)
    const displayPublishedDate =
        typeof entity.published_at === 'number' &&
        Number.isFinite(entity.published_at)
            ? formatSearchResultDate(
                  entity.published_at,
                  searchResultDateFormat,
              )
            : undefined
    const matchDescriptions = renderMatchSnippetDescriptions({
        snippets,
        query,
        chunkMatches,
        shouldShrink: isCompact,
    })
    const showDescriptionSkeleton =
        isStreamingImport &&
        !matchDescriptions &&
        !trimNonEmptyString(entity.description)
    return (
        <>
            <ResultCardTitleRow viewMode={viewMode}>
                {showTitleSkeleton ? (
                    <ResultCardTitleSkeleton />
                ) : (
                    <HighlightedText
                        text={entity.title || entity.url}
                        query={query}
                    />
                )}
            </ResultCardTitleRow>
            <WebMetadataLine
                faviconCandidates={
                    showFaviconSkeleton ? undefined : faviconCandidates
                }
                hasFavicon={!showFaviconSkeleton && Boolean(hasFavicon)}
                showFaviconSkeleton={showFaviconSkeleton}
                displayDomain={displayDomain}
                omitTextSpacing={
                    viewMode === 'grid' &&
                    !matchDescriptions &&
                    !entity.description &&
                    !showDescriptionSkeleton
                }
                displayAuthor={displayAuthor}
                displayPublishedDate={displayPublishedDate}
                shouldResolveImages={shouldResolveImages}
                bgModules={bgModules}
                listMetadataTags={
                    viewMode === 'list' ? listMetadataTags : undefined
                }
            />
            {
                <div
                    className={cn(
                        'result-card-text-section',
                        (viewMode !== 'grid' ||
                            matchDescriptions ||
                            entity.description ||
                            showDescriptionSkeleton) &&
                            'pt-1',
                    )}
                >
                    {showDescriptionSkeleton ? (
                        <ResultCardDescriptionSkeleton viewMode={viewMode} />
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
                    ) : (
                        entity.description && (
                            <div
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
                                        {
                                            <HighlightedText
                                                text={entity.description}
                                                query={query}
                                            />
                                        }
                                    </div>
                                }
                            </div>
                        )
                    )}
                </div>
            }
        </>
    )
}
type WebMetadataLineProps = {
    omitTextSpacing?: boolean
    faviconCandidates?: ReturnType<typeof getFaviconCandidateSources>
    hasFavicon: boolean
    showFaviconSkeleton?: boolean
    displayDomain?: string
    displayAuthor?: string
    displayPublishedDate?: string
    shouldResolveImages?: boolean
    bgModules?: ExtUIContextType['bgModules']
    listMetadataTags?: React.ReactNode
    trailing?: ReactNode
}
const WebFaviconLoadingFallback = ({ height }: { height: string }) => (
    <GlobeIcon size={height} className="shrink-0 text-muted-foreground" />
)
export const WebMetadataLine = ({
    omitTextSpacing,
    faviconCandidates,
    hasFavicon,
    showFaviconSkeleton = false,
    displayDomain,
    displayAuthor,
    displayPublishedDate,
    shouldResolveImages,
    bgModules,
    listMetadataTags,
    trailing,
}: WebMetadataLineProps) => {
    const metadataParts = [
        displayDomain,
        displayAuthor,
        displayPublishedDate,
    ].filter((part): part is string => trimNonEmptyString(part) != null)
    if (
        !hasFavicon &&
        !showFaviconSkeleton &&
        metadataParts.length === 0 &&
        listMetadataTags == null &&
        trailing == null
    ) {
        return null
    }
    return (
        <div
            className={cn(
                'flex items-center gap-1.5 min-w-0',
                'w-full box-border min-h-0',
                !omitTextSpacing && 'mb-3',
            )}
        >
            {showFaviconSkeleton ? (
                <Skeleton
                    data-testid="pending-import-favicon-skeleton"
                    className="block w-4.5 h-4.5 shrink-0"
                />
            ) : (
                hasFavicon &&
                faviconCandidates && (
                    <span
                        className={cn(
                            'inline-flex items-center justify-center w-4.5 h-4.5 shrink-0 overflow-hidden',
                        )}
                    >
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
                            loadingFallback={
                                <WebFaviconLoadingFallback height="18px" />
                            }
                            shouldResolve={shouldResolveImages}
                            bgModules={bgModules}
                            className="w-4.5 h-4.5 shrink-0 object-contain"
                        />
                    </span>
                )
            )}
            {metadataParts.length > 0 && (
                <span
                    className={cn(
                        'inline-flex items-center gap-1.5 min-w-0 text-sm leading-none font-normal text-foreground/70',
                    )}
                >
                    {metadataParts.map((part, index) => (
                        <span
                            key={`${part}-${index}`}
                            className={cn(
                                'inline-flex items-center gap-1.5 min-w-0',
                            )}
                        >
                            {index > 0 && (
                                <span
                                    aria-hidden="true"
                                    className={cn('flex-none')}
                                >
                                    ·
                                </span>
                            )}
                            <span
                                className={cn(
                                    'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
                                )}
                            >
                                {part}
                            </span>
                        </span>
                    ))}
                </span>
            )}
            {trailing}
            {listMetadataTags ? (
                <div
                    data-testid="list-metadata-tags"
                    className={cn(
                        'flex items-center flex-1 min-w-0 ml-1.5 result-card-header-tags',
                    )}
                >
                    {listMetadataTags}
                </div>
            ) : null}
        </div>
    )
}
export const WebPreviewPlaceholder = ({
    entity,
    bgModules,
    runtimeConfig,
}: {
    entity: WebLikeEntity
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
}) => {
    const faviconCandidates = getFaviconCandidateSources(entity, runtimeConfig)
    const entityFaviconUrl = trimNonEmptyString(entity.favicon_url)
    const hasFavicon =
        entityFaviconUrl != null &&
        (faviconCandidates.src != null ||
            faviconCandidates.fallbackSrcs.length > 0)
    return (
        <div
            data-testid="web-preview-placeholder"
            className={cn(
                'f3-ThumbnailContainer overflow-hidden relative',
                'bg-background',
                cn(
                    'w-full aspect-video block bg-card',
                    cn('flex items-center justify-center bg-muted', undefined),
                ),
            )}
        >
            {hasFavicon ? (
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
                    loadingFallback={
                        <WebFaviconLoadingFallback height="32px" />
                    }
                    bgModules={bgModules}
                    className="w-8 h-8"
                />
            ) : (
                <GlobeIcon size="32px" className="shrink-0" />
            )}
        </div>
    )
}
export const renderWebResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const {
        bgModules,
        entity,
        isStreamingImport = false,
        matchedMediaIndices,
        props,
        query,
        searchResultDateFormat,
        runtimeConfig,
        snippets,
        previewChunkMatches,
        uiContext,
        viewMode,
    } = params
    const webEntity = entity as WebLikeEntity
    const spec: ContentTypeRenderSpec = {}
    if (
        props.isCurrentPage ||
        (entity as SearchResultEntity).fakeType === 'add-current-page'
    ) {
        const faviconCandidates = getFaviconCandidateSources(
            webEntity,
            runtimeConfig,
        )
        const hasFavicon =
            faviconCandidates.src || faviconCandidates.fallbackSrcs.length > 0
        const isAddCurrentPageOption =
            (entity as SearchResultEntity).fakeType === 'add-current-page'
        spec.children = (
            <>
                {uiContext === 'search-results' && isAddCurrentPageOption && (
                    <div
                        data-result-card-mobile-action-target="true"
                        className={cn(
                            'flex items-center gap-3 min-w-0 shrink-0',
                            viewMode === 'list' && 'mr-24',
                        )}
                    >
                        {hasFavicon && (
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
                                loadingFallback={
                                    <WebFaviconLoadingFallback height="16px" />
                                }
                                bgModules={bgModules}
                                className="w-4 h-4"
                            />
                        )}
                        <div
                            className={cn(
                                'flex flex-1 flex-col gap-1.5 min-w-0',
                            )}
                        >
                            <div
                                data-result-card-mobile-action-target="true"
                                className={cn(
                                    'text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0',
                                )}
                            >
                                Current Page
                            </div>
                            {
                                <div
                                    className={cn(
                                        'text-base text-muted-foreground block overflow-visible',
                                        cn('wrap-anywhere', 'break-words'),
                                        cn('text-muted-foreground text-sm'),
                                    )}
                                    data-result-card-description="true"
                                >
                                    {
                                        <HighlightedText
                                            text={
                                                webEntity.title || webEntity.url
                                            }
                                            query={query}
                                        />
                                    }
                                </div>
                            }
                        </div>
                    </div>
                )}
                {uiContext === 'search-results' && !isAddCurrentPageOption && (
                    <>
                        {
                            <div
                                data-result-card-mobile-action-target="true"
                                className={cn(
                                    'flex items-center gap-3 min-w-0 shrink-0',
                                    viewMode === 'list'
                                        ? 'mr-24 pb-1.5'
                                        : 'pb-2',
                                )}
                            >
                                {
                                    <div
                                        data-result-card-mobile-action-target="true"
                                        className={cn(
                                            'text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0',
                                        )}
                                    >
                                        <HighlightedText
                                            text={
                                                webEntity.title || webEntity.url
                                            }
                                            query={query}
                                        />
                                    </div>
                                }
                            </div>
                        }
                        <WebMetadataLine
                            faviconCandidates={faviconCandidates}
                            hasFavicon={Boolean(hasFavicon)}
                            displayDomain={getDisplayHost(webEntity.url)}
                            displayAuthor={trimNonEmptyString(webEntity.author)}
                            displayPublishedDate={
                                typeof webEntity.published_at === 'number' &&
                                Number.isFinite(webEntity.published_at)
                                    ? formatSearchResultDate(
                                          webEntity.published_at,
                                          searchResultDateFormat,
                                      )
                                    : undefined
                            }
                            bgModules={bgModules}
                        />
                    </>
                )}
                {!isAddCurrentPageOption && (
                    <div className="result-card-text-section">
                        {webEntity.description && (
                            <div
                                className={cn(
                                    'text-base text-muted-foreground block overflow-visible',
                                    cn('wrap-anywhere', 'break-words'),
                                )}
                                data-result-card-description="true"
                            >
                                {
                                    <HighlightedText
                                        text={webEntity.description}
                                        query={query}
                                    />
                                }
                            </div>
                        )}
                    </div>
                )}
            </>
        )
        return spec
    }
    if ((entity as SearchResultEntity).fakeType === 'add-everything') {
        spec.children = (
            <>
                {uiContext === 'search-results' && (
                    <div
                        data-result-card-mobile-action-target="true"
                        className={cn(
                            'flex items-center gap-3 min-w-0 shrink-0',
                            viewMode === 'list' && 'mr-24',
                        )}
                    >
                        <Icon icon="memexLogoSolid" size="20px" />
                        <div
                            className={cn(
                                'flex flex-1 flex-col gap-1.5 min-w-0',
                            )}
                        >
                            <div
                                data-result-card-mobile-action-target="true"
                                className={cn(
                                    'text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0',
                                )}
                            >
                                Include my Library
                            </div>
                            {
                                <div
                                    className={cn(
                                        'text-base text-muted-foreground block overflow-visible',
                                        cn('wrap-anywhere', 'break-words'),
                                        cn('text-muted-foreground text-sm'),
                                    )}
                                    data-result-card-description="true"
                                >
                                    {'Finds relevant content for your prompt'}
                                </div>
                            }
                        </div>
                    </div>
                )}
            </>
        )
        return spec
    }
    const webPreviewAssetContentId =
        getStoredWebPreviewAssetContentId(webEntity)
    const originalPreviewImageUrl = webEntity.image_url?.trim()
    const storedPreviewImageUrl = originalPreviewImageUrl
        ? getPublicAssetUrl(
              {
                  path: getGlobalImageAssetPath(webPreviewAssetContentId),
              },
              runtimeConfig,
          )
        : null
    if (storedPreviewImageUrl) {
        spec.media = (
            <ImageWithLoading
                src={storedPreviewImageUrl}
                fallbackSrc={originalPreviewImageUrl}
                fallbackSrcs={[storedPreviewImageUrl]}
                retryUnavailable={{
                    maxAttempts: 5,
                    intervalMs: 5_000,
                }}
                retryUnavailableFallbackSrcs={[storedPreviewImageUrl]}
                fallbackContent={
                    <WebPreviewPlaceholder
                        entity={webEntity}
                        bgModules={bgModules}
                        runtimeConfig={runtimeConfig}
                    />
                }
                $contentId={webEntity.id}
                $isMatched={matchedMediaIndices.has(0)}
                containerComponent="div"
                imageComponent="img"
                bgModules={bgModules}
                containerClassName="f3-ThumbnailContainer overflow-hidden relative bg-background h-(--thumbnail-container-20) flex items-center justify-center w-full aspect-video block bg-card"
                imageClassName="object-cover"
            />
        )
    } else if (isStreamingImport) {
        spec.media = <ResultCardMediaSkeleton viewMode={viewMode} />
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.preserveTagsWhenShrunk = true
    spec.pretextTextBody = describePlainTextBodyForView({
        viewMode,
        text: webEntity.description,
        snippets,
        chunkMatches: previewChunkMatches,
    })
    if (storedPreviewImageUrl || isStreamingImport) {
        spec.collapsedTextLines = 2
    } else if (viewMode === 'list') {
        spec.media = (
            <WebPreviewPlaceholder
                entity={webEntity}
                bgModules={bgModules}
                runtimeConfig={runtimeConfig}
            />
        )
    }
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
        listMetadataTags,
    }) => (
        <WebContent
            entity={webEntity}
            snippets={snippets}
            chunkMatches={previewChunkMatches}
            query={query}
            viewMode={viewMode}
            isCompact={isCompact}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
            bgModules={bgModules}
            listMetadataTags={listMetadataTags}
            searchResultDateFormat={searchResultDateFormat}
            runtimeConfig={runtimeConfig}
            isStreamingImport={isStreamingImport}
        />
    )
    return spec
}

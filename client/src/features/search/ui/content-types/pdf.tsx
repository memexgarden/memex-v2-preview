import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type { ResultCardViewMode } from '../result-cards/logic'
import { type ReactNode } from 'react'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { PdfContentEntity } from '@app/common/features/page-interactions/types'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { getGlobalImageAssetPath, getPublicAssetUrl } from '@/utils/image-url'
import { extractSnippetsFromChunkMatches } from '../../utils'
import { SearchResultEntity, SearchSnippet } from '../search-container/logic'
import { HighlightedText } from '../result-cards/utils'
import { getPdfIngestionStatus } from '../result-cards/utils/top-level-helpers'
import { RowMediaPlaceholder } from './annotation'
import { ResultCardMediaSkeleton } from './result-card-skeletons'
import { ResultCardTitleRow, WebMetadataLine } from './web'
import { ImageWithLoading } from './image'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import { describePdfTextBodyForView } from './list-text-body-layouts'
import { FileTextIcon } from '@/features/icons'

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
                    <Badge className="shrink-0">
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
type ShrinkableTextBodyRenderProps = {
    textBodyRef?: React.Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}
export const PDFContent = ({
    entity,
    snippets = [],
    chunkMatches,
    query = '',
    viewMode,
    isCompact: _isCompact = false,
    showTitleLoading = false,
    showMetadataLoading = false,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
}: {
    entity: PdfContentEntity
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    query?: string
    viewMode?: ResultCardViewMode
    isCompact?: boolean
    showTitleLoading?: boolean
    showMetadataLoading?: boolean
} & ShrinkableTextBodyRenderProps) => {
    const matchDescriptions = renderMatchSnippetDescriptions({
        snippets,
        query,
        chunkMatches,
        shouldShrink: false,
        renderLatex: true,
        maxVisibleSnippets: viewMode === 'list' ? 1 : undefined,
        clampRowsToOneLine: viewMode === 'list',
    })
    const authors = Array.isArray(entity.authors)
        ? entity.authors
              .map((author) => author.trim())
              .filter((author) => author.length > 0)
              .join(', ')
        : ''
    const abstract = entity.abstract?.trim() ?? ''
    const publishedYear =
        typeof entity.published_at === 'number' &&
        Number.isFinite(entity.published_at)
            ? new Date(entity.published_at).getUTCFullYear()
            : null
    const metadataSubtitle =
        matchDescriptions == null &&
        (authors.length > 0 || publishedYear != null) ? (
            <WebMetadataLine
                hasFavicon={false}
                displayAuthor={authors}
                trailing={
                    publishedYear != null ? (
                        <Badge className="shrink-0">{publishedYear}</Badge>
                    ) : undefined
                }
            />
        ) : null
    const previewContent =
        matchDescriptions ??
        (abstract.length > 0 ? (
            <div
                className={cn(
                    'text-base text-muted-foreground block overflow-visible',
                    'wrap-anywhere break-words',
                    cn(
                        viewMode === 'list' &&
                            "line-clamp-1 [.result-card-frame[data-result-card-expanded='true']_&]:line-clamp-none",
                        'block overflow-visible',
                    ),
                )}
                data-result-card-description="true"
            >
                {<HighlightedText text={abstract} query={query} renderLatex />}
            </div>
        ) : showMetadataLoading ? (
            <PdfMetadataLoading viewMode={viewMode} />
        ) : null)
    return (
        <>
            <ResultCardTitleRow
                viewMode={viewMode}
                icon={<FileTextIcon size="22px" className="shrink-0" />}
            >
                {showTitleLoading ? (
                    <PdfTitleLoading />
                ) : (
                    <HighlightedText
                        text={entity.title || 'PDF Document'}
                        query={query}
                        renderLatex
                    />
                )}
            </ResultCardTitleRow>
            <div className="result-card-text-section">
                {(metadataSubtitle != null || previewContent != null) && (
                    <div className={cn('flex flex-col gap-1')}>
                        {metadataSubtitle}
                        {previewContent != null && (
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
                                {previewContent}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </>
    )
}
export const renderPdfResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const {
        bgModules,
        entity,
        isStreamingImport = false,
        matchedMediaIndices,
        runtimeConfig,
        viewMode,
    } = params
    const pendingPdfImport = (entity as SearchResultEntity).pendingPdfImport
    const pdfStatus = getPdfIngestionStatus(entity)
    const pdfPreviewImageUrl =
        pendingPdfImport?.status === 'uploading'
            ? null
            : getPublicAssetUrl(
                  {
                      path: getGlobalImageAssetPath(entity.id),
                  },
                  runtimeConfig,
              )
    const pdfAbstract = (entity as PdfContentEntity).abstract?.trim() ?? ''
    const hasPdfTitle =
        'title' in entity &&
        typeof entity.title === 'string' &&
        entity.title.trim().length > 0
    const showPdfMetadataLoading =
        pendingPdfImport?.status === 'uploading' ||
        pdfStatus === 'indexing-started' ||
        pdfStatus === 'pending' ||
        pdfStatus === 'queued' ||
        pdfStatus === 'running' ||
        (isStreamingImport && pdfAbstract.length === 0)
    const showPdfTitleLoading =
        (pendingPdfImport?.status === 'uploading' || isStreamingImport) &&
        !hasPdfTitle
    const spec: ContentTypeRenderSpec = {
        media: pdfPreviewImageUrl ? (
            <ImageWithLoading
                src={pdfPreviewImageUrl}
                $contentId={entity.id}
                $isMatched={matchedMediaIndices.has(0)}
                containerComponent="div"
                imageComponent="img"
                bgModules={bgModules}
                fallbackContent={
                    viewMode === 'list' ? (
                        <RowMediaPlaceholder entityType={entity.type} />
                    ) : undefined
                }
                containerClassName="f3-ThumbnailContainer overflow-hidden relative bg-background h-(--thumbnail-container-20) flex items-center justify-center w-full aspect-video block bg-card"
                imageClassName="size-full object-contain"
            />
        ) : isStreamingImport ? (
            <ResultCardMediaSkeleton viewMode={viewMode} />
        ) : null,
    }
    applyAdaptiveTextBodyShrink(spec, params)
    if (viewMode === 'list') {
        spec.collapsedTextLines = 1
    } else if (pdfPreviewImageUrl) {
        spec.collapsedTextLines = 2
    }
    spec.pretextTextBody = describePdfTextBodyForView({
        viewMode,
        abstract: (entity as PdfContentEntity).abstract?.trim() ?? '',
        snippets: params.snippets,
        chunkMatches: params.previewChunkMatches,
        isMetadataLoading: showPdfMetadataLoading,
    })
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
    }) => (
        <PDFContent
            entity={entity as PdfContentEntity}
            snippets={params.snippets}
            chunkMatches={params.previewChunkMatches}
            query={params.query}
            viewMode={viewMode}
            isCompact={isCompact}
            showTitleLoading={showPdfTitleLoading}
            showMetadataLoading={showPdfMetadataLoading}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
        />
    )
    return spec
}
export const PdfMetadataLoading = ({
    viewMode,
}: {
    viewMode?: ResultCardViewMode
}) => (
    <div
        aria-label="Loading PDF description"
        className={cn(
            "flex flex-col gap-1.5 [.result-card-frame[data-view-mode='list']_&]:self-center [.result-card-frame[data-view-mode='list']_&]:flex-none [.result-card-frame[data-view-mode='list']_&]:w-full",
        )}
    >
        <Skeleton className="w-5/6 h-2" />
        {viewMode !== 'list' && (
            <>
                <Skeleton className="w-2/3 h-2" />
                <Skeleton className="w-3/4 h-2" />
            </>
        )}
    </div>
)
export const PdfTitleLoading = () => (
    <div
        aria-label="Loading PDF title"
        className={cn('items-center flex h-5 w-full')}
    >
        <Skeleton className="w-7/12 h-2" />
    </div>
)

import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type { ResultCardViewMode } from '../result-cards/logic'
import { SearchResultEntity } from '../search-container/logic'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type ReactNode } from 'react'
import { Badge } from '@/features/core/ui/coss/badge'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { SubstackPublicationContentEntity } from '@app/common/features/page-interactions/types'
import { getPublicAssetUrl } from '@app/common/utils/image-url'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { extractSnippetsFromChunkMatches } from '../../utils'
import { SearchSnippet } from '../search-container/logic'
import { HighlightedText } from '../result-cards/utils'
import { CachedImage } from './image'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import { describePlainTextBodyForView } from './list-text-body-layouts'
import { RssIcon } from '@/features/icons'

const trimNonEmptyString = (value?: string | null): string | undefined => {
    if (typeof value !== 'string') {
        return undefined
    }
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}
const getDisplayHost = (url: string | undefined): string | undefined => {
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
const getPublicationAvatarUrl = (
    avatarPath: string | undefined,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined => {
    const normalizedPath = trimNonEmptyString(avatarPath)
    if (!normalizedPath) {
        return undefined
    }
    return getPublicAssetUrl(
        {
            path: normalizedPath.startsWith('images/')
                ? normalizedPath
                : `images/${normalizedPath}`,
            delivery: 'function',
        },
        runtimeConfig,
    )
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
export const SubstackPublicationContent = ({
    entity,
    snippets = [],
    chunkMatches,
    query = '',
    isCompact = false,
    viewMode,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    listMetadataTags,
    bgModules,
    runtimeConfig,
}: {
    entity: SubstackPublicationContentEntity
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    query?: string
    isCompact?: boolean
    viewMode?: ResultCardViewMode
    bgModules?: ExtUIContextType['bgModules']
    listMetadataTags?: React.ReactNode
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
} & ShrinkableTextBodyRenderProps) => {
    const avatarUrl = getPublicationAvatarUrl(entity.avatar_path, runtimeConfig)
    const publicationName =
        entity.title || entity.author_name || 'Substack publication'
    const publicationUrl = formatPublicationUrlForDisplay(
        entity.feed_url || entity.site_url,
    )
    const publicationHost = getDisplayHost(entity.site_url || entity.feed_url)
    const matchDescriptions = renderMatchSnippetDescriptions({
        snippets,
        query,
        chunkMatches,
        shouldShrink: isCompact,
    })
    return (
        <>
            {viewMode === 'list' ? (
                <div
                    data-result-card-mobile-action-target="true"
                    className={cn(
                        'flex items-center gap-3 min-w-0 shrink-0 mr-24',
                    )}
                >
                    <div
                        data-result-card-mobile-action-target="true"
                        className={cn(
                            'text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0',
                        )}
                    >
                        <HighlightedText text={publicationName} query={query} />
                    </div>
                </div>
            ) : (
                <div
                    data-result-card-mobile-action-target="true"
                    className={cn('flex items-start gap-3 min-w-0 shrink-0')}
                >
                    <div
                        className={cn(
                            'items-center bg-muted flex shrink-0 h-11 justify-center overflow-hidden w-11',
                        )}
                    >
                        {avatarUrl ? (
                            <CachedImage
                                src={avatarUrl}
                                alt=""
                                component="img"
                                bgModules={bgModules}
                                className="h-full object-cover w-full"
                            />
                        ) : (
                            <RssIcon size="20px" className="shrink-0" />
                        )}
                    </div>
                    <div className={cn('flex flex-1 flex-col gap-1 min-w-0')}>
                        {
                            <div
                                data-result-card-mobile-action-target="true"
                                className={cn(
                                    'text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0',
                                    undefined,
                                )}
                            >
                                {
                                    <HighlightedText
                                        text={publicationName}
                                        query={query}
                                    />
                                }
                            </div>
                        }
                        {publicationUrl && (
                            <div className={cn('block min-w-0 truncate')}>
                                {
                                    <HighlightedText
                                        text={publicationUrl}
                                        query={query}
                                    />
                                }
                            </div>
                        )}
                    </div>
                </div>
            )}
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
                ) : (
                    entity.description && (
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
            {viewMode === 'list' && publicationHost ? (
                <div
                    className={cn('flex items-center gap-1.5 min-w-0 min-h-0')}
                >
                    {avatarUrl ? (
                        <CachedImage
                            src={avatarUrl}
                            alt=""
                            component="img"
                            bgModules={bgModules}
                            className="w-4 h-4"
                        />
                    ) : (
                        <RssIcon size="16px" className="shrink-0" />
                    )}
                    <span
                        className={cn(
                            'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
                        )}
                    >
                        <HighlightedText text={publicationHost} query={query} />
                    </span>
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
            ) : null}
        </>
    )
}
const formatPublicationUrlForDisplay = (url?: string): string =>
    (url ?? '').trim().replace(/^(?:https?:\/\/)?(?:www\.)?/i, '')
export const renderSubstackPublicationResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const publicationEntity = params.entity as SubstackPublicationContentEntity
    const avatarUrl = getPublicationAvatarUrl(
        publicationEntity.avatar_path,
        params.runtimeConfig,
    )
    const spec: ContentTypeRenderSpec = {}
    spec.media =
        params.viewMode === 'list' ? (
            <div
                className={cn(
                    'f3-PublicationPreviewFrame items-center aspect-video bg-card flex justify-center overflow-hidden w-full',
                )}
            >
                {avatarUrl ? (
                    <CachedImage
                        src={avatarUrl}
                        alt=""
                        component="img"
                        bgModules={params.bgModules}
                        className="h-7 object-cover w-7"
                    />
                ) : (
                    <RssIcon size="24px" className="shrink-0" />
                )}
            </div>
        ) : null
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describePlainTextBodyForView({
        viewMode: params.viewMode,
        text: publicationEntity.description,
        snippets: params.snippets,
        chunkMatches: params.previewChunkMatches,
    })
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
        listMetadataTags,
    }) => (
        <SubstackPublicationContent
            entity={publicationEntity}
            query={params.query}
            snippets={params.snippets}
            chunkMatches={params.previewChunkMatches}
            viewMode={params.viewMode}
            isCompact={isCompact}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
            listMetadataTags={listMetadataTags}
            bgModules={params.bgModules}
            runtimeConfig={params.runtimeConfig}
        />
    )
    return spec
}

import { Button } from '@/features/core/ui/coss/button'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import type {
    ContentTypeRenderParams,
    ContentTypeRenderSpec,
} from './render-spec'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type MemexContentEntityResolver } from '@/ui-scripts/content-entity-resolver'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { ContentEntity } from '@app/common/features/page-interactions/types'
import { cn } from '@/features/core/ui/coss/lib/utils'
import Icon from '@/features/icons/icon'
import {
    PageEntity,
    SelectorEntity,
} from '@app/common/features/page-interactions/types'
import { getContentEntityUrl } from '@/utils/page-interactions'
import { getPublicImageUrl } from '@/utils/image-url'
import { useLayoutEffect } from 'react'
import { getViewerUrlForContentEntity } from '@/utils/open-in-viewer'
import { MemexStaticContent } from '@/ui-scripts/ui-capabilities'
import { useUIContext } from '@/ui-scripts/context-provider'
import {
    FAVICON_IMAGE_CACHE_TTL_MS,
    getFaviconCandidateSources,
} from '../../utils'
import { resolveEntityFromCache } from '../result-cards/logic'
import {
    useBrowseResultReferenceCache,
    useSearchResultDetails,
} from '../result-cards/search-result-details'
import type { ResultCardViewMode } from '../result-cards/logic'
import { HighlightedText } from '../result-cards/utils'
import { CachedImage } from './image'
import { FileTextIcon, GlobeIcon } from '@/features/icons'

const ReferenceHeaderFaviconLoadingFallback = () => (
    <GlobeIcon size="18px" className="shrink-0 opacity-45" />
)
const ReferenceHeaderIcon = ({
    entity,
    bgModules,
    runtimeConfig,
}: {
    entity: ContentEntity
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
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
const selectorReferenceContentCache = new Map<string, JSONContent>()

export const useStableSelectorReferenceContent = (
    selectorId: string,
): JSONContent => {
    const cached = selectorReferenceContentCache.get(selectorId)
    if (cached != null) {
        return cached
    }
    const content: JSONContent = {
        type: 'doc',
        content: [
            {
                type: 'memex-reference',
                attrs: {
                    contentId: selectorId,
                },
            },
        ],
    }
    if (selectorReferenceContentCache.size >= 500) {
        const oldestKey = selectorReferenceContentCache.keys().next().value
        if (oldestKey != null) {
            selectorReferenceContentCache.delete(oldestKey)
        }
    }
    selectorReferenceContentCache.set(selectorId, content)
    return content
}
export const SelectorContent = ({
    entity,
    query = '',
    contentEntitiesById,
    userId,
    readOnlyEditorRuntime,
    contentEntityResolver,
    bgModules,
    runtimeConfig,
    viewMode,
}: {
    entity: SelectorEntity
    query?: string
    contentEntitiesById: Record<string, ContentEntity>
    userId?: string
    readOnlyEditorRuntime?: ExtUIContextType
    contentEntityResolver?: MemexContentEntityResolver
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
    viewMode?: ResultCardViewMode
}) => {
    const context = useUIContext()
    const { cache, onLayoutChange, isBrowseResult } =
        useBrowseResultReferenceCache()
    const { contentId, state: details } = useSearchResultDetails()
    const selectorReferenceContent = useStableSelectorReferenceContent(
        entity.id,
    )
    const parent_id = entity.target_id
    const parentEntity =
        (isBrowseResult && parent_id != null
            ? cache.contentEntities[parent_id]
            : undefined) ??
        resolveEntityFromCache(contentEntitiesById, parent_id)
    const isParentLoading =
        isBrowseResult &&
        parent_id != null &&
        contentId != null &&
        details.browseReferenceStateByContentEntityId[contentId] === 'running'
    // Effect: updates the virtual item after the reference header fills in.
    useLayoutEffect(() => {
        if (parentEntity != null) onLayoutChange?.()
    }, [onLayoutChange, parentEntity])
    const parentOpenUrl = parentEntity
        ? ((parentEntity.type === 'pdf'
              ? getViewerUrlForContentEntity(parentEntity, runtimeConfig)
              : null) ??
          getContentEntityUrl(parentEntity, runtimeConfig, {
              userId,
              getPublicImageUrl,
          }))
        : null
    const parentTitle =
        parentEntity == null
            ? ''
            : (parentEntity as PageEntity).title ||
              (parentEntity as PageEntity).url ||
              ''
    const handleParentTitleClick = (event: React.MouseEvent) => {
        event.stopPropagation()
        if (!parentOpenUrl) {
            event.preventDefault()
        }
    }
    return (
        <>
            {parentEntity ? (
                <div
                    data-result-card-mobile-action-target="true"
                    className={cn(
                        'flex items-center gap-3 min-w-0 shrink-0',
                        viewMode === 'list' && 'mr-24',
                    )}
                >
                    <ReferenceHeaderIcon
                        entity={parentEntity}
                        bgModules={bgModules}
                        runtimeConfig={runtimeConfig}
                    />
                    {parentOpenUrl ? (
                        <Button
                            variant="link"
                            render={
                                <a
                                    href={parentOpenUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    aria-label={parentTitle || parentOpenUrl}
                                />
                            }
                            onClick={handleParentTitleClick}
                            data-result-card-mobile-action-target="true"
                            className={cn(
                                'truncate flex-1 min-w-0 cursor-pointer',
                                undefined,
                            )}
                        >
                            {
                                <HighlightedText
                                    text={parentTitle}
                                    query={query}
                                />
                            }
                        </Button>
                    ) : (
                        <div
                            data-result-card-mobile-action-target="true"
                            className={cn(
                                'text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0',
                            )}
                        >
                            <HighlightedText text={parentTitle} query={query} />
                        </div>
                    )}
                </div>
            ) : isParentLoading ? (
                <Skeleton aria-hidden="true" className="h-6 w-full" />
            ) : null}
            <MemexStaticContent
                runtime={
                    isBrowseResult
                        ? context
                        : (readOnlyEditorRuntime ?? context)
                }
                contentEntityResolver={contentEntityResolver}
                editorId={`search-selector-${entity.id}`}
                content={selectorReferenceContent}
                highlightQuery={query}
                assetUserId={userId}
            />
        </>
    )
}
export const renderSelectorResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => ({
    children: (
        <SelectorContent
            entity={params.entity as SelectorEntity}
            query={params.query}
            contentEntitiesById={params.contentEntitiesById}
            userId={params.currentUserId}
            readOnlyEditorRuntime={params.readOnlyEditorRuntime}
            contentEntityResolver={params.contentEntityResolver}
            bgModules={params.bgModules}
            runtimeConfig={params.runtimeConfig}
            viewMode={params.viewMode}
        />
    ),
})

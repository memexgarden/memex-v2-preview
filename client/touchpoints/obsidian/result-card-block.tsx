import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { ObsidianResultCardContextLogic } from '@/features/obsidian/ui/obsidian-result-card-context-logic'
import { ObsidianResultCardPayloadLogic } from '@/features/obsidian/ui/obsidian-result-card-payload-logic'
import type { FC, PropsWithChildren } from 'react'
import type {
    AnnotationEntity,
    ContentEntity,
    PageEntity,
    RedditContentEntity,
    TagEntity,
    TweetContentEntity,
    TwitterProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import { getContentEntityUrl } from '@/utils/page-interactions'
import {
    findAnnotationTargetReferenceId,
    getAnnotationReferenceContentIds,
} from '@app/common/features/annotations/util/reference-content-ids'
import { UniversalResultCard } from '@/features/search/ui/result-cards'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { getAnnotationTitle } from '@/features/search/ui/utils/safe-content'
import type { ObsidianExternalUrlServiceInterface } from '@/features/obsidian/services/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { ObsidianRenderedResultCardLogic } from './obsidian-rendered-result-card-logic'
import { ObsidianRuntime, ObsidianRuntimeProvider } from './runtime'

const PayloadScopedContext: FC<
    PropsWithChildren<{
        entity: ContentEntity
        tagEntities?: TagEntity[]
        relatedContentEntities?: ContentEntity[]
    }>
> = ({ entity, tagEntities, relatedContentEntities, children }) => {
    const context = useUIContext()
    // The Logic puts the payload's entities, tags and references into the
    // global cache, where the card's subscriptions pick them up.
    useLogic({
        LogicClass: ObsidianResultCardContextLogic,
        deps: { globalLogic: context.globalLogic },
        inputs: { entity, relatedContentEntities, tagEntities },
    })

    return <>{children}</>
}

const getEntityTitle = (entity: ContentEntity): string => {
    if (entity.type === 'annotation') {
        return getAnnotationTitle(entity as AnnotationEntity)
    }

    if (
        entity.type === 'web' ||
        entity.type === 'pdf' ||
        entity.type === 'youtube'
    ) {
        return (entity as PageEntity).title || (entity as PageEntity).url
    }

    if (entity.type === 'twitter' || entity.type === 'reddit') {
        return (entity as TweetContentEntity | RedditContentEntity).text
    }

    if (entity.type === 'twitterProfile') {
        return (
            (entity as TwitterProfileContentEntity).author_name ||
            (entity as TwitterProfileContentEntity).description ||
            (entity as TwitterProfileContentEntity).author_handle ||
            entity.id
        )
    }

    return entity.id
}

const RenderedResultCard: FC<{
    entity: ContentEntity
    snippets?: Array<string | { text: string; offset: number }>
    externalUrls: ObsidianExternalUrlServiceInterface
    onOpenExternalUrl: (url: string) => Promise<void> | void
    onOpenNotes: (params: {
        contentEntityId: string
        title: string
    }) => Promise<void>
}> = ({ entity, snippets, externalUrls, onOpenExternalUrl, onOpenNotes }) => {
    const context = useUIContext()
    const globalState = useLogicState(context.globalLogic)
    const userId = globalState.user?.id
    const contentEntities = globalState.contentEntities
    const referencesByContentEntityId = globalState.referencesByContentEntityId
    const url =
        getContentEntityUrl(entity, context.services.runtimeConfig, {
            userId,
            getParentEntity: (id) =>
                contentEntities[id] as ContentEntity | undefined,
            getRelatedContentIds: (id) =>
                getContentEntityReferenceIds(
                    referencesByContentEntityId[id]?.contentEntityIds,
                ),
        }) ?? null
    const notesTargetContentId = (() => {
        if (entity.type !== 'annotation') {
            return entity.id
        }

        const annotationReferenceIds = getAnnotationReferenceContentIds({
            annotationContent: (entity as AnnotationEntity).content,
            relatedContentIds: getContentEntityReferenceIds(
                referencesByContentEntityId[entity.id]?.contentEntityIds,
            ),
        })

        return (
            findAnnotationTargetReferenceId({
                annotationContent: (entity as AnnotationEntity).content,
                referenceContentIds: annotationReferenceIds,
            }) ??
            annotationReferenceIds[0] ??
            entity.id
        )
    })()
    const notesTargetEntity = contentEntities[notesTargetContentId] ?? entity
    const notesTargetTitle = getEntityTitle(notesTargetEntity)

    const { logic } = useLogic({
        LogicClass: ObsidianRenderedResultCardLogic,
        deps: { externalUrls },
        inputs: { url, notesTargetContentId, notesTargetTitle, onOpenNotes },
    })

    const hint = url
        ? 'Click to open original document. Shift+click to open notes in Memex sidebar.'
        : 'Shift+click to open notes in Memex sidebar.'

    return (
        // The host ignores clicks whose path includes a button.
        <LazyTooltip
            render={
                <div
                    role="group"
                    aria-label={notesTargetTitle}
                    aria-description={hint}
                    className="memex-obsidian-result-card-block"
                    data-result-url={url ?? ''}
                    data-notes-content-id={notesTargetContentId}
                    data-notes-title={notesTargetTitle}
                />
            }
            content={hint}
        >
            <UniversalResultCard
                entity={entity}
                snippets={snippets}
                disableActions
                annotationHydrationState="partial-error"
                onOpenExternalUrl={onOpenExternalUrl}
                onClick={logic.handleCardClick}
            />
        </LazyTooltip>
    )
}

export const ObsidianResultCardBlock: FC<{
    runtime: ObsidianRuntime
    source: string
    isolationRoot?: ShadowRoot
    onOpenExternalUrl: (url: string) => Promise<void> | void
    onOpenNotes: (params: {
        contentEntityId: string
        title: string
    }) => Promise<void>
}> = ({ runtime, source, isolationRoot, onOpenExternalUrl, onOpenNotes }) => {
    const { logic } = useLogic({
        LogicClass: ObsidianResultCardPayloadLogic,
        deps: { source },
    })
    const payload = logic.payload

    if (payload == null) {
        return <div>Invalid Memex result card payload.</div>
    }

    return (
        <ObsidianRuntimeProvider
            runtime={runtime}
            isolationRoot={isolationRoot}
        >
            <PayloadScopedContext
                entity={payload.entity}
                tagEntities={payload.tagEntities}
                relatedContentEntities={payload.relatedContentEntities}
            >
                <RenderedResultCard
                    entity={payload.entity}
                    snippets={payload.snippets}
                    externalUrls={runtime.externalUrls}
                    onOpenExternalUrl={onOpenExternalUrl}
                    onOpenNotes={onOpenNotes}
                />
            </PayloadScopedContext>
        </ObsidianRuntimeProvider>
    )
}

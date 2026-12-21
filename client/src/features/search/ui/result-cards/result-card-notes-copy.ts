import type {
    AnnotationEntity,
    ContentEntity,
} from '@app/common/features/page-interactions/types'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import {
    getResultTemplateSetting,
    type ResultTemplateSettings,
} from '@app/common/features/result-templates'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { buildAnnotationCopyText } from '@/utils/annotation-export'
import { resolveEntityFromCache } from '@/utils/content-entity'
import { lazyResultCardTransfer } from '@/ui-scripts/lazy-ui-modules'
import type { SearchResultEntity } from '../search-container/logic'
import type { ResultCardCopyActionContext } from './logic-state'

export async function buildResultCardNotesClipboardText(params: {
    entity: SearchResultEntity
    context: ResultCardCopyActionContext
    currentResultTemplateSettings: ResultTemplateSettings
    signal: AbortSignal
    loadNotesForCopy: (loadParams: {
        globalLogic: ExtUIContextType['globalLogic'] | undefined
        contentId: string
    }) => Promise<void>
}): Promise<string | null> {
    const {
        entity,
        context,
        currentResultTemplateSettings,
        signal,
        loadNotesForCopy,
    } = params
    const {
        services,
        globalLogic: resultCardGlobalLogic,
        contentEntitiesById,
        referencesByContentEntityId,
        tagEntitiesById,
        currentUserId,
        notesReferenceCacheKey,
    } = context
    if (entity.type === 'annotation' || services == null) {
        return null
    }
    await loadNotesForCopy({
        globalLogic: resultCardGlobalLogic,
        contentId: notesReferenceCacheKey,
    })
    if (signal.aborted) return null
    const latestGlobalState = resultCardGlobalLogic?.state
    const noteContentEntitiesById = {
        ...contentEntitiesById,
        ...(latestGlobalState?.contentEntities ?? {}),
    }
    const noteReferencesByContentEntityId = {
        ...referencesByContentEntityId,
        ...(latestGlobalState?.referencesByContentEntityId ?? {}),
    }
    const noteTagEntitiesById = {
        ...tagEntitiesById,
        ...(resultCardGlobalLogic?.plugins.tags.state.tagEntities ?? {}),
    }
    const noteReferences = [notesReferenceCacheKey, entity.id].flatMap(
        (contentId) =>
            noteReferencesByContentEntityId[contentId]?.contentEntityIds ?? [],
    )
    const notes = [
        ...new Map(
            noteReferences
                .filter((reference) => reference.type !== 'reply')
                .map((reference) =>
                    resolveEntityFromCache(
                        noteContentEntitiesById,
                        reference.id,
                    ),
                )
                .filter(
                    (note): note is AnnotationEntity =>
                        note?.type === 'annotation',
                )
                .map((note) => [note.id, note] as const),
        ).values(),
    ]
    if (notes.length === 0) {
        return null
    }
    const annotationTemplateSetting = getResultTemplateSetting(
        currentResultTemplateSettings,
        'annotation',
    )
    const useAnnotationTemplate =
        context.isObsidianHostedSurface ||
        (annotationTemplateSetting.mode === 'custom' &&
            annotationTemplateSetting.template.trim().length > 0)
    const transferModule = useAnnotationTemplate
        ? await lazyResultCardTransfer.load()
        : null
    if (signal.aborted) return null
    const renderedNotes = notes
        .map((note) => {
            if (useAnnotationTemplate && transferModule != null) {
                return transferModule.buildObsidianResultCardTransferData(
                    {
                        entity: note,
                        userId: currentUserId,
                        tagEntitiesById: noteTagEntitiesById,
                        contentEntitiesById: noteContentEntitiesById,
                        referencesByContentEntityId:
                            noteReferencesByContentEntityId,
                        resultTemplateSettings: currentResultTemplateSettings,
                    },
                    services?.runtimeConfig,
                ).markdown
            }
            return buildAnnotationCopyText({
                entity: note,
                runtimeConfig: services.runtimeConfig,
                contentEntitiesById: noteContentEntitiesById,
                relatedContentIds: getContentEntityReferenceIds(
                    noteReferencesByContentEntityId[note.id]?.contentEntityIds,
                ),
                userId: currentUserId,
                getParentEntity: (id) =>
                    noteContentEntitiesById[id] as ContentEntity | undefined,
                getRelatedContentIds: (id) =>
                    getContentEntityReferenceIds(
                        noteReferencesByContentEntityId[id]?.contentEntityIds,
                    ),
            })
        })
        .filter((note): note is string => note != null)
        .map((note) => note.trim())
        .filter((note) => note.length > 0)
    return renderedNotes.length > 0 ? renderedNotes.join('\n\n') : null
}

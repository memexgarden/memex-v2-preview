import type {
    AnnotationEntity,
    ContentEntityReference,
    ContentEntity,
    SelectorEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import {
    mergeContentEntityReferences,
    toContentEntityReferences,
} from '@app/common/features/page-interactions/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type {
    DemoShadowLogic,
    DemoShadowState,
} from './background/demo-shadow-logic'
export type { DemoShadowState } from './background/demo-shadow-logic'

export function mergeDemoShadowIntoGlobalState(
    globalLogic: ExtUIContextType['globalLogic'],
    state: DemoShadowState,
): void {
    globalLogic.replaceContentEntityCache(
        {
            ...globalLogic.state.contentEntities,
            ...state.contentEntities,
        },
        {
            ...globalLogic.state.referencesByContentEntityId,
            ...state.referencesByContentEntityId,
        },
    )
    const tags = globalLogic.plugins.tags
    tags.setCachedLibraryTags({
        ...tags.state,
        tagEntities: {
            ...tags.state.tagEntities,
            ...state.tagEntities,
        },
        tagFolders: {
            ...tags.state.tagFolders,
            ...state.tagFolders,
        },
    })
}

export function createDemoTagEntity(params: {
    id: string
    name: string
}): TagEntity {
    const now = Date.now()
    return {
        id: params.id,
        name: params.name,
        created_at: now,
        updated_at: now,
    }
}

export function createDemoAnnotationEntity(params: {
    id: string
    metadata: Record<string, unknown>
    tagIds: string[]
}): AnnotationEntity {
    const now = Date.now()
    return {
        id: params.id,
        type: 'annotation',
        created_at: now,
        updated_at: now,
        tag_ids: params.tagIds,
        ...(params.metadata as Partial<AnnotationEntity>),
    } as AnnotationEntity
}

export function addDemoContentEntities(
    store: DemoShadowLogic,
    entities: ContentEntity[],
): void {
    store.update((state) => ({
        ...state,
        contentEntities: {
            ...state.contentEntities,
            ...Object.fromEntries(
                entities.map((entity) => [entity.id, entity]),
            ),
        },
    }))
}

export function addDemoReferences(params: {
    store: DemoShadowLogic
    sourceId: string
    targetIds: string[]
}): void {
    params.store.update((state) => ({
        ...state,
        referencesByContentEntityId: {
            ...state.referencesByContentEntityId,
            [params.sourceId]: {
                contentEntityIds: mergeContentEntityReferences(
                    state.referencesByContentEntityId[params.sourceId]
                        ?.contentEntityIds,
                    toContentEntityReferences(params.targetIds),
                ),
                tagIds:
                    state.referencesByContentEntityId[params.sourceId]
                        ?.tagIds ?? [],
            },
        },
    }))
}

export function toDemoSelectorSaveResult(selector: SelectorEntity) {
    return {
        ok: true as const,
        entity: selector,
        isNew: true,
    }
}

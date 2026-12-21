import { useContext } from 'react'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import type { ExtUIContextType } from '@/ui-scripts/types'
import {
    MemexContentEntityResolverContext,
    MemexEditorRuntimeContext,
} from './contexts'
import {
    createContentEntityResolverFromState,
    resolveContentEntityByAnyIdFromCache,
    type MemexContentEntityResolver,
} from '../content-entity-resolver'

export function useMemexEditorRuntime(): ExtUIContextType {
    const runtime = useContext(MemexEditorRuntimeContext)
    if (runtime == null) {
        throw new Error(
            'Memex editor node views must be rendered inside MemexEditorRuntimeContext',
        )
    }
    return runtime
}

export function useMemexContentEntityResolver(): MemexContentEntityResolver {
    const runtime = useMemexEditorRuntime()
    const resolver = useContext(MemexContentEntityResolverContext)
    return (
        resolver ??
        createContentEntityResolverFromState(() => runtime.globalLogic.state)
    )
}

/**
 * The content cache as a reference pill reads it in render. The pill follows
 * only the cache entries of `ids`, and of the target and image of each
 * selector among them: it renders again when one of those entries is loaded,
 * changes or is deleted, and not for other cache writes. It gets the live
 * cache of the editor's resolver, with the resolver's own entities, whenever
 * it renders, or an empty map when `ids` holds no id.
 *
 * Node views render through portals inside the editor, so the runtime context
 * gives them the editor's global Logic.
 */
export function useReferencePillContentEntities(
    ids: ReadonlyArray<string | null | undefined>,
): Record<string, ContentEntity> {
    const runtime = useMemexEditorRuntime()
    const resolver = useMemexContentEntityResolver()
    const globalState = useLogicState(runtime.globalLogic)
    return followReferencePillEntities(globalState, resolver, ids)
}

const NO_CONTENT_ENTITIES: Record<string, ContentEntity> = {}

/**
 * `globalState` is the pill's `useLogicState` state: reading an entry of its
 * cache makes the pill follow that entry. As an argument it also makes React
 * Compiler read the live cache again when the state changes, instead of
 * keeping the cache of an earlier render.
 */
function followReferencePillEntities(
    globalState: Readonly<ExtUIContextType['globalState']>,
    resolver: MemexContentEntityResolver,
    ids: ReadonlyArray<string | null | undefined>,
): Record<string, ContentEntity> {
    const presentIds = ids.filter(
        (id): id is string => typeof id === 'string' && id.length > 0,
    )
    // Reading the cache without reading an entry of it would make the pill
    // follow the whole cache.
    if (presentIds.length === 0) {
        return NO_CONTENT_ENTITIES
    }
    const followed = globalState.contentEntities
    const contentEntities = resolver.getContentEntitiesById()
    const follow = (id: unknown) => {
        if (typeof id === 'string' && id.length > 0) {
            // Reads the entry only for the record. Its fields are read from
            // the live cache, so the record compares the entry as a whole.
            Reflect.get(followed, id)
        }
    }
    for (const id of presentIds) {
        follow(id)
        const entity = resolveContentEntityByAnyIdFromCache(contentEntities, id)
        if (entity == null) {
            continue
        }
        follow(entity.id)
        const related = entity as {
            target_id?: unknown
            image_id?: unknown
            image?: unknown
        }
        follow(related.target_id)
        follow(related.image_id)
        follow(related.image)
    }
    return contentEntities
}

/**
 * The resolver's entity for `id`, read again when the pill's followed cache
 * (`contentEntities` of `useReferencePillContentEntities`) changes.
 */
export function resolveReferencePillEntity<
    T extends ContentEntity = ContentEntity,
>(
    contentEntities: Record<string, ContentEntity>,
    resolver: MemexContentEntityResolver,
    id: string | undefined,
): T | null {
    return (
        resolveContentEntityByAnyIdFromCache<T>(contentEntities, id) ??
        resolver.resolveContentEntityByAnyId<T>(id)
    )
}

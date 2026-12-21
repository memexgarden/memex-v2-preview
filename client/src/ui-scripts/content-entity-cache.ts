import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { CachedContentEntity } from '@/features/global-ui-state/types'

export type { CachedContentEntity } from '@/features/global-ui-state/types'

export function resolveCurrentContentEntity(state: {
    currentContentEntity?: ContentEntity['id']
    contentEntities: Record<string, CachedContentEntity>
}): CachedContentEntity | undefined {
    return state.currentContentEntity
        ? state.contentEntities[state.currentContentEntity]
        : undefined
}

export function getContentEntityIdentityIds(
    entity: CachedContentEntity | null | undefined,
    fallbackId?: string | null,
): Set<string> {
    const runtimeEntity = entity as
        | (CachedContentEntity & {
              content_id?: unknown
              userLibraryId?: unknown
          })
        | null
        | undefined

    return new Set(
        [
            fallbackId,
            entity?.id,
            getCanonicalContentEntityId(entity),
            entity?.external_id,
            runtimeEntity?.content_id,
            runtimeEntity?.userLibraryId,
        ].filter(
            (id): id is string =>
                typeof id === 'string' && id.trim().length > 0,
        ),
    )
}

export function resolveContentEntityByAnyId(
    state: {
        contentEntities: Record<string, CachedContentEntity>
    },
    id?: string,
): CachedContentEntity | undefined {
    if (!id) {
        return undefined
    }

    const direct = state.contentEntities[id]
    if (direct) {
        return direct
    }

    return Object.values(state.contentEntities).find((entity) =>
        getContentEntityIdentityIds(entity).has(id),
    )
}

export function resolveUserLibraryIdByAnyId(
    state: {
        contentEntities: Record<string, CachedContentEntity>
    },
    id?: string,
): string | undefined {
    return resolveContentEntityByAnyId(state, id)?.id
}

type RuntimeContentEntity = ContentEntity & {
    content_id?: string
    userLibraryId?: string
    target_entity?: unknown
    targetEntity?: unknown
    target_content?: unknown
    targetContent?: unknown
}

function isContentEntity(value: unknown): value is ContentEntity {
    return (
        value != null &&
        typeof value === 'object' &&
        typeof (value as { id?: unknown }).id === 'string' &&
        typeof (value as { type?: unknown }).type === 'string'
    )
}

function getNestedTargetEntities(entity: ContentEntity): ContentEntity[] {
    const runtimeEntity = entity as RuntimeContentEntity
    return [
        runtimeEntity.target_entity,
        runtimeEntity.targetEntity,
        runtimeEntity.target_content,
        runtimeEntity.targetContent,
    ].filter(isContentEntity)
}

function toClientContentEntity(entity: ContentEntity): ContentEntity {
    const runtimeEntity = entity as RuntimeContentEntity
    const {
        content_id: legacyContentEntityId,
        userLibraryId: _legacyUserLibraryId,
        ...entityWithoutLegacyIds
    } = runtimeEntity
    const canonicalId = legacyContentEntityId?.trim() || entity.id
    return { ...entityWithoutLegacyIds, id: canonicalId } as ContentEntity
}

export function getCanonicalContentEntityId(
    entity: ContentEntity | null | undefined,
): string | undefined {
    return entity ? toClientContentEntity(entity).id : undefined
}

export function normalizeLoadedContentEntity(
    entity: ContentEntity,
): ContentEntity {
    const normalizedEntity = toClientContentEntity(entity)
    const runtimeEntity = normalizedEntity as RuntimeContentEntity
    const normalizedTargets = {
        ...(isContentEntity(runtimeEntity.target_entity)
            ? {
                  target_entity: normalizeLoadedContentEntity(
                      runtimeEntity.target_entity,
                  ),
              }
            : {}),
        ...(isContentEntity(runtimeEntity.targetEntity)
            ? {
                  targetEntity: normalizeLoadedContentEntity(
                      runtimeEntity.targetEntity,
                  ),
              }
            : {}),
        ...(isContentEntity(runtimeEntity.target_content)
            ? {
                  target_content: normalizeLoadedContentEntity(
                      runtimeEntity.target_content,
                  ),
              }
            : {}),
        ...(isContentEntity(runtimeEntity.targetContent)
            ? {
                  targetContent: normalizeLoadedContentEntity(
                      runtimeEntity.targetContent,
                  ),
              }
            : {}),
    }
    return Object.keys(normalizedTargets).length === 0
        ? normalizedEntity
        : ({ ...normalizedEntity, ...normalizedTargets } as ContentEntity)
}

export function flattenLoadedContentEntities(
    entities: ContentEntity[],
): ContentEntity[] {
    const entitiesById = new Map<string, ContentEntity>()
    const topLevelEntityIds = new Set(
        entities.map((entity) => toClientContentEntity(entity).id),
    )
    const visit = (
        entity: ContentEntity,
        ancestry: Set<string>,
        isTopLevel: boolean,
    ) => {
        const normalizedEntity = normalizeLoadedContentEntity(entity)
        if (ancestry.has(normalizedEntity.id)) return
        if (isTopLevel || !topLevelEntityIds.has(normalizedEntity.id)) {
            entitiesById.set(normalizedEntity.id, normalizedEntity)
        }
        const nextAncestry = new Set(ancestry)
        nextAncestry.add(normalizedEntity.id)
        for (const nestedEntity of getNestedTargetEntities(normalizedEntity)) {
            visit(nestedEntity, nextAncestry, false)
        }
    }
    for (const entity of entities) visit(entity, new Set(), true)
    return [...entitiesById.values()]
}

export function buildLoadedContentEntityCacheEntries(
    entities: ContentEntity[],
): Array<[string, ContentEntity]> {
    return flattenLoadedContentEntities(entities).map((entity) => [
        entity.id,
        entity,
    ])
}

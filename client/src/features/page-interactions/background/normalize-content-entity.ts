import type { ContentEntity } from '@app/common/features/page-interactions/types'

type RuntimeContentEntity = ContentEntity & {
    content_id?: string
    contentEntityId?: string
    userLibraryId?: string
    target_entity?: unknown
    targetEntity?: unknown
    target_content?: unknown
    targetContent?: unknown
}

function resolveRuntimeContentEntityId(entity: RuntimeContentEntity): string {
    const contentEntityId =
        typeof entity.content_id === 'string' &&
        entity.content_id.trim().length > 0
            ? entity.content_id
            : typeof entity.contentEntityId === 'string' &&
                entity.contentEntityId.trim().length > 0
              ? entity.contentEntityId
              : entity.id

    return contentEntityId
}

function isContentEntity(value: unknown): value is ContentEntity {
    return (
        value != null &&
        typeof value === 'object' &&
        typeof (value as { id?: unknown }).id === 'string' &&
        typeof (value as { type?: unknown }).type === 'string'
    )
}

export function normalizeContentEntityForClient<T extends ContentEntity>(
    entity: T,
): T {
    const runtimeEntity = entity as RuntimeContentEntity
    const contentEntityId = resolveRuntimeContentEntityId(runtimeEntity)
    const {
        content_id: _contentId,
        contentEntityId: _contentEntityId,
        userLibraryId: _userLibraryId,
        ...clientEntity
    } = runtimeEntity

    const normalizedEntity = {
        ...clientEntity,
        id: contentEntityId,
    } as T
    const normalizedRuntimeEntity = normalizedEntity as RuntimeContentEntity

    if (isContentEntity(runtimeEntity.target_entity)) {
        normalizedRuntimeEntity.target_entity = normalizeContentEntityForClient(
            runtimeEntity.target_entity,
        )
    }
    if (isContentEntity(runtimeEntity.targetEntity)) {
        normalizedRuntimeEntity.targetEntity = normalizeContentEntityForClient(
            runtimeEntity.targetEntity,
        )
    }
    if (isContentEntity(runtimeEntity.target_content)) {
        normalizedRuntimeEntity.target_content =
            normalizeContentEntityForClient(runtimeEntity.target_content)
    }
    if (isContentEntity(runtimeEntity.targetContent)) {
        normalizedRuntimeEntity.targetContent = normalizeContentEntityForClient(
            runtimeEntity.targetContent,
        )
    }

    return normalizedRuntimeEntity as T
}

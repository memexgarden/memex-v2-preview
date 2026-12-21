import {
    generateUUID,
    type ContentEntity,
    type FunctionHandlerDeps,
    type SavedContentEntity,
} from './save-content-entity-shared'

export function buildDemoSavedEntity(
    data: Partial<ContentEntity>,
    deps: FunctionHandlerDeps,
): SavedContentEntity {
    const now = deps.getServerTimestamp()
    const contentEntityId =
        typeof data.id === 'string' && data.id.trim().length > 0
            ? data.id
            : generateUUID()
    const contentType =
        typeof data.type === 'string' && data.type.trim().length > 0
            ? data.type
            : 'web'

    return {
        ...data,
        id: contentEntityId,
        contentEntityId,
        type: contentType,
        created_at: typeof data.created_at === 'number' ? data.created_at : now,
        updated_at: now,
        isNew: true,
        isUpdate: false,
    } as SavedContentEntity
}

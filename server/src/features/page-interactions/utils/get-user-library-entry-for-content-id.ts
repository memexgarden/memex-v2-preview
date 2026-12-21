import {
    isUuidString,
    type FunctionHandlerDeps,
} from './save-content-entity-shared'

export async function getUserLibraryEntryForContentId(params: {
    deps: { storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'> }
    userId: string
    contentEntityId: string
}): Promise<{ id: string; contentId: string } | undefined> {
    if (!isUuidString(params.contentEntityId)) {
        return undefined
    }

    const data =
        await params.deps.storage.pageInteractions.findUserLibraryEntry({
            userId: params.userId,
            contentEntityId: params.contentEntityId,
        })

    return data?.id && data.content_id
        ? { id: data.id, contentId: data.content_id }
        : undefined
}

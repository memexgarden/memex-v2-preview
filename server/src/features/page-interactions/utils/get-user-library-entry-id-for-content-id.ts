import {
    isUuidString,
    type FunctionHandlerDeps,
} from './save-content-entity-shared'

export async function getUserLibraryEntryIdForContentId(params: {
    deps: FunctionHandlerDeps
    userId: string
    contentEntityId: string
}): Promise<string | undefined> {
    if (!isUuidString(params.contentEntityId)) {
        return undefined
    }

    return (
        await params.deps.storage.pageInteractions.findUserLibraryEntry({
            userId: params.userId,
            contentEntityId: params.contentEntityId,
        })
    )?.id
}

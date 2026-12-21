import {
    isUuidString,
    type FunctionHandlerDeps,
} from './save-content-entity-shared'

export async function resolveRequiredReferenceIdForRelationship(params: {
    deps: FunctionHandlerDeps
    referenceId: string
}): Promise<string> {
    if (!isUuidString(params.referenceId)) {
        throw new Error(
            `Content relationship reference must be a content entity id: ${params.referenceId}`,
        )
    }

    if (
        !(await params.deps.storage.pageInteractions.contentEntityExists(
            params.referenceId,
        ))
    ) {
        throw new Error(
            `Content relationship reference not found for id: ${params.referenceId}`,
        )
    }

    return params.referenceId
}

import {
    triggerAutoTagContentBestEffort,
    type FunctionHandlerDeps,
} from './save-content-entity-shared'

export function scheduleAutoTagContentInvocation(params: {
    deps: FunctionHandlerDeps
    contentEntityId: string
    contentType: string
    userId?: string
    processingRequestId?: string
}): void {
    if (params.contentType === 'selector') {
        return
    }

    const invocationPromise = triggerAutoTagContentBestEffort(
        params.deps,
        {
            content_entity_id: params.contentEntityId,
            content_type: params.contentType,
            user_id: params.userId,
            processing_request_id: params.processingRequestId,
        },
        'save-content-entity:auto-tag-content',
    )

    const waitUntil = params.deps.services.edgeRuntime.getWaitUntil()
    if (waitUntil) {
        waitUntil(invocationPromise)
        return
    }

    void invocationPromise
}

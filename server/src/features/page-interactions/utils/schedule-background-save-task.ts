import { type FunctionHandlerDeps } from './save-content-entity-shared'

export function scheduleBackgroundSaveTask(params: {
    deps: FunctionHandlerDeps
    promise: Promise<unknown>
    contentEntityId?: string
    contentType?: string
}): void {
    params.deps.backgroundTaskTracker?.track({
        functionName: 'save-content-entity',
        promise: params.promise,
        contextLabel: 'save-content-entity:wait-for-fetch-tail',
        payload: {
            contentEntityId: params.contentEntityId,
            contentType: params.contentType,
        },
    })

    const waitUntil = params.deps.services.edgeRuntime.getWaitUntil()
    if (waitUntil) {
        waitUntil(params.promise)
        return
    }

    void params.promise
}

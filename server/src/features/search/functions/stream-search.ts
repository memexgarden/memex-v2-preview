import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
    SearchRequest,
} from '../../../functions/types'
import {
    StreamSearchLogic,
    type StreamSearchInput,
} from '../logic/stream-search-logic'

export type { StreamSearchInput }
export { StreamSearchLogic }

export async function streamSearch(
    input: StreamSearchInput,
    deps: Pick<FunctionHandlerDeps, 'streamSearchWorkflow'> & SearchRequest,
): Promise<Response> {
    return deps.streamSearchWorkflow(input, {
        request: deps.request,
        userId: deps.userId,
        authClaims: deps.authClaims,
        getApiUrl: deps.getApiUrl,
        getPublishableKey: deps.getPublishableKey,
        isServiceRequest: deps.isServiceRequest,
        fixtureBundleId: deps.fixtureBundleId,
        invokeFunction: deps.invokeFunction,
        invokeRegisteredFunction: deps.invokeRegisteredFunction,
        backgroundTaskTracker: deps.backgroundTaskTracker,
    })
}

export const streamSearchOptions: FunctionHandlerOptions = {
    demoAccess: 'read',
    anonymousAccessAllowed: true,
}

import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
    SearchRequest,
} from '../../../functions/types'
import { agentRuntimeServiceAuth } from '../../../functions/agent-runtime-service-auth'
import type {
    SearchContentApiInput,
    SearchContentApiOutput,
} from '../logic/search-content-api-logic'

export type { SearchContentApiInput, SearchContentApiOutput }
export { SearchContentApiLogic } from '../logic/search-content-api-logic'

export async function searchContentApi(
    input: SearchContentApiInput,
    deps: Pick<FunctionHandlerDeps, 'searchWorkflow'> & SearchRequest,
): Promise<SearchContentApiOutput> {
    return deps.searchWorkflow.searchContentApi(input, {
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

export const searchContentApiOptions: FunctionHandlerOptions = {
    demoAccess: 'read',
    anonymousAccessAllowed: true,
    serviceAuth: agentRuntimeServiceAuth,
}

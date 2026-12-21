import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { FetchImageProxyInput, FetchImageProxyOutput } from '../types'

export async function fetchImageProxy(
    input: FetchImageProxyInput,
    deps: FunctionHandlerDeps,
): Promise<FetchImageProxyOutput> {
    if (!input.url) {
        throw new Error('URL is required')
    }
    return deps.imageProxyWorkflow.execute({ input, getApiUrl: deps.getApiUrl })
}

export const fetchImageProxyOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}

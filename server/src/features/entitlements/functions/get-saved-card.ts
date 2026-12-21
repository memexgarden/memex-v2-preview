import type { GetSavedCardOutput } from '../types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function getSavedCard(
    _payload: Record<string, never>,
    deps: FunctionHandlerDeps,
): Promise<GetSavedCardOutput> {
    return deps.checkoutWorkflow.getSavedCard(deps.userId)
}

export const getSavedCardOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}

import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function createBillingPortal(
    _payload: Record<string, never>,
    deps: FunctionHandlerDeps,
): Promise<{ portalUrl: string }> {
    return deps.billingPortalWorkflow.createBillingPortalSession(deps.userId)
}

export const createBillingPortalOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}

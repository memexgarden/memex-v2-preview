import type { CheckoutInput, CheckoutOutput } from '../types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function checkout(
    payload: CheckoutInput,
    deps: FunctionHandlerDeps,
): Promise<CheckoutOutput> {
    const idempotencyKey =
        deps.request.headers.get('Idempotency-Key')?.trim() || undefined
    return deps.checkoutWorkflow.checkout({
        userId: deps.userId,
        payload,
        idempotencyKey,
        // The wrappers set authClaims only for a verified session JWT, never
        // for an API key or for a nested call that MCP makes for its caller.
        isSignedInSession: deps.authClaims != null && !deps.isServiceRequest,
    })
}

export const checkoutOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
    allowApiKey: true,
}

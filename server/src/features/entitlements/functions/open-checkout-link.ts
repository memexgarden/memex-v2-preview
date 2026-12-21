import type { OpenCheckoutLinkInput, OpenCheckoutLinkOutput } from '../types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function openCheckoutLink(
    payload: OpenCheckoutLinkInput,
    deps: FunctionHandlerDeps,
): Promise<OpenCheckoutLinkOutput> {
    return deps.checkoutWorkflow.openCheckoutLink(payload?.token)
}

// The signed token is the authorization: the person who follows the link may
// not be signed in, and the link only lets them pay for the account it names.
export const openCheckoutLinkOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}

import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type {
    ManageXDeveloperCredentialsInput,
    ManageXDeveloperCredentialsOutput,
} from '../types'

export type {
    ManageXDeveloperCredentialsInput,
    ManageXDeveloperCredentialsOutput,
} from '../types'

export const manageXDeveloperCredentialsOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}

export async function manageXDeveloperCredentials(
    input: ManageXDeveloperCredentialsInput,
    deps: FunctionHandlerDeps,
): Promise<ManageXDeveloperCredentialsOutput> {
    return deps.twitterWorkflow.manageXDeveloperCredentials(input, deps)
}

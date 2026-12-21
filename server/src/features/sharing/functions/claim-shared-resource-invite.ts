import type {
    ClaimSharedResourceInviteInput,
    ClaimSharedResourceInviteOutput,
} from '@app/common/features/sharing/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'
import { ClaimSharedResourceInviteLogic } from '../logic/claim-shared-resource-invite-logic'

export const claimSharedResourceInviteOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export async function claimSharedResourceInvite(
    input: ClaimSharedResourceInviteInput,
    deps: FunctionHandlerDeps,
): Promise<ClaimSharedResourceInviteOutput> {
    if (!deps.userId) {
        throw new Error('User not authenticated')
    }

    return new ClaimSharedResourceInviteLogic(deps).execute({
        input,
        userId: deps.userId,
    })
}

import type {
    ResolveSharedInviteInput,
    ResolveSharedInviteOutput,
} from '@app/common/features/sharing/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'
import { SharedInviteLookupError, SharingLogic } from '../logic/sharing-logic'

export const resolveSharedInviteOptions: FunctionHandlerOptions = {
    anonymousAccessAllowed: true,
}

export async function resolveSharedInvite(
    input: ResolveSharedInviteInput,
    deps: FunctionHandlerDeps,
): Promise<ResolveSharedInviteOutput> {
    try {
        return await new SharingLogic(deps).resolveSharedInvite(input)
    } catch (error) {
        if (error instanceof SharedInviteLookupError) {
            Object.assign(error, {
                httpStatus:
                    error.errorCode === 'SHARED_INVITE_KEY_REQUIRED'
                        ? 400
                        : 404,
            })
        }
        throw error
    }
}

import type {
    GetUserProfilesByIdsInput,
    GetUserProfilesByIdsOutput,
} from '@app/common/features/users/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'

export const getUserProfilesByIdsOptions: FunctionHandlerOptions = {
    demoAccess: 'read',
    requiresAuth: false,
}

export async function getUserProfilesByIds(
    input: GetUserProfilesByIdsInput,
    deps: FunctionHandlerDeps,
): Promise<GetUserProfilesByIdsOutput> {
    return deps.usersWorkflow.getUserProfilesByIds.execute(input)
}

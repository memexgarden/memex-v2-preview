import type {
    CreateSharedSearchScopeInput,
    CreateSharedSearchScopeOutput,
} from '@app/common/features/sharing/types'
import type {
    FunctionHandlerOptions,
    FunctionHandlerDeps,
} from '~/functions/types'
import { SharingLogic } from '../logic/sharing-logic'

export const createSharedSearchScopeOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export async function createSharedSearchScope(
    input: CreateSharedSearchScopeInput,
    deps: FunctionHandlerDeps,
): Promise<CreateSharedSearchScopeOutput> {
    return new SharingLogic(deps).createSharedSearchScope(input)
}

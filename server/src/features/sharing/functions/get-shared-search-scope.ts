import type {
    GetSharedSearchScopeInput,
    GetSharedSearchScopeOutput,
} from '@app/common/features/sharing/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'
import { SharingLogic } from '../logic/sharing-logic'

export const getSharedSearchScopeOptions: FunctionHandlerOptions = {
    anonymousAccessAllowed: true,
}

export async function getSharedSearchScope(
    input: GetSharedSearchScopeInput,
    deps: FunctionHandlerDeps,
): Promise<GetSharedSearchScopeOutput> {
    return new SharingLogic(deps).getSharedSearchScope(input)
}

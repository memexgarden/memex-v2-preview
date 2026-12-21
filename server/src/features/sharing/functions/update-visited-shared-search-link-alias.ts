import type {
    UpdateVisitedSharedSearchLinkAliasInput,
    UpdateVisitedSharedSearchLinkAliasOutput,
} from '@app/common/features/sharing/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'
import { SharingLogic } from '../logic/sharing-logic'

export const updateVisitedSharedSearchLinkAliasOptions: FunctionHandlerOptions =
    {
        requiresAuth: true,
    }

export async function updateVisitedSharedSearchLinkAlias(
    input: UpdateVisitedSharedSearchLinkAliasInput,
    deps: FunctionHandlerDeps,
): Promise<UpdateVisitedSharedSearchLinkAliasOutput> {
    return new SharingLogic(deps).updateVisitedSharedSearchLinkAlias(input)
}

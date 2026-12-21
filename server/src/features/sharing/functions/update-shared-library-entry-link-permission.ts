import type {
    UpdateSharedLibraryEntryLinkPermissionInput,
    UpdateSharedLibraryEntryLinkPermissionOutput,
} from '@app/common/features/sharing/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'
import { agentRuntimeServiceAuth } from '~/functions/agent-runtime-service-auth'
import { SharingLogic } from '../logic/sharing-logic'

export const updateSharedLibraryEntryLinkPermissionOptions: FunctionHandlerOptions =
    {
        requiresAuth: true,
        serviceAuth: agentRuntimeServiceAuth,
    }

export async function updateSharedLibraryEntryLinkPermission(
    input: UpdateSharedLibraryEntryLinkPermissionInput,
    deps: FunctionHandlerDeps,
): Promise<UpdateSharedLibraryEntryLinkPermissionOutput> {
    return new SharingLogic(deps).updateSharedLibraryEntryLinkPermission(input)
}

import type {
    UpdateSharedLibraryEntryLinkMetadataInput,
    UpdateSharedLibraryEntryLinkMetadataOutput,
} from '@app/common/features/sharing/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'
import { SharingLogic } from '../logic/sharing-logic'

export const updateSharedLibraryEntryLinkMetadataOptions: FunctionHandlerOptions =
    {
        requiresAuth: true,
    }

export async function updateSharedLibraryEntryLinkMetadata(
    input: UpdateSharedLibraryEntryLinkMetadataInput,
    deps: FunctionHandlerDeps,
): Promise<UpdateSharedLibraryEntryLinkMetadataOutput> {
    return new SharingLogic(deps).updateSharedLibraryEntryLinkMetadata(input)
}

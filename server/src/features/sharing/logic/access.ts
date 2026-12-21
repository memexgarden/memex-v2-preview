import {
    buildSharedSearchInput,
    ensurePublicSharedGrantForToken,
    isContentIdWithinSharedLibraryEntryReadScope,
    resolvePublicSharedAccessContext,
} from '../utils'

export interface SharingAccessWorkflow {
    buildSharedSearchInput: typeof buildSharedSearchInput
    ensurePublicSharedGrantForToken: typeof ensurePublicSharedGrantForToken
    isContentIdWithinSharedLibraryEntryReadScope: typeof isContentIdWithinSharedLibraryEntryReadScope
    resolvePublicSharedAccessContext: typeof resolvePublicSharedAccessContext
}

export function createSharingAccessWorkflow(): SharingAccessWorkflow {
    return {
        buildSharedSearchInput,
        ensurePublicSharedGrantForToken,
        isContentIdWithinSharedLibraryEntryReadScope,
        resolvePublicSharedAccessContext,
    }
}

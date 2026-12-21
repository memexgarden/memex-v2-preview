import type {
    SharedResourceAccessMode,
    SharedResourceGrantRole,
} from '@app/common/features/sharing/types'

export const DEFAULT_SHARED_LIBRARY_ENTRY_RESOURCE_TYPE = 'library_entry'

export function isPublicSharedResourceAccessMode(
    accessMode: SharedResourceAccessMode,
): boolean {
    return (
        accessMode === 'public_link' || accessMode === 'public_link_contribute'
    )
}

export function getEffectiveSharedResourceGrantRole(params: {
    accessMode: SharedResourceAccessMode
    grantRole: SharedResourceGrantRole
}): SharedResourceGrantRole {
    return params.accessMode === 'public_link_contribute'
        ? 'writer'
        : params.grantRole
}

import { buildSharedReadPath } from '@app/common/features/sharing/shared-link-url'
import type { FunctionHandlerDeps } from '~/functions/types'

function getSharingLinkAccessForAccessMode(
    accessMode: 'public_link' | 'public_link_contribute',
): 'view' | 'collaborate' {
    return accessMode === 'public_link_contribute' ? 'collaborate' : 'view'
}

export function buildApiSharingLinkResponse(
    link: Awaited<
        ReturnType<
            FunctionHandlerDeps['mcpRuntimeWorkflow']['listSharedLibraryEntryLinks']
        >
    >['links'][number],
    shareLinkOrigin: string,
) {
    const accessMode =
        link.accessMode === 'public_link_contribute'
            ? 'public_link_contribute'
            : 'public_link'
    const sharePath = buildSharedReadPath({
        contentId: link.contentId,
        inviteToken: link.publicToken,
        mode: 'notes',
    })

    return {
        sharedResourceId: link.sharedResourceId,
        contentId: link.contentId,
        contentType: link.contentType,
        access: getSharingLinkAccessForAccessMode(accessMode),
        accessMode,
        publicToken: link.publicToken,
        shareUrl: `${shareLinkOrigin}${sharePath}`,
        title: link.title,
        description: link.description,
        createdAt: link.createdAt,
    }
}

import {
    Avatar,
    AvatarImage,
    AvatarFallback,
} from '@/features/core/ui/coss/avatar'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { SharedResourceGrantListItem } from '@app/common/features/sharing/types'
import {
    getMemexUserAvatarUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import type { ExtDependencies } from '@/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useResolvedImageCandidateWithBgModules } from '@/features/image-support/ui/use-resolved-image-candidate'

export function ViewWriterAvatar(props: {
    grant: SharedResourceGrantListItem
    imageResolverBgModules?: ExtDependencies['bgModules']
}) {
    const context = useUIContext()
    const label =
        props.grant.profile?.name?.trim() ||
        props.grant.name?.trim() ||
        'Shared user'
    const { resolvedSrc } = useResolvedImageCandidateWithBgModules(
        getMemexUserAvatarUrl(
            props.grant.userId,
            context.services.runtimeConfig,
        ),
        props.imageResolverBgModules,
        {
            maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
        },
    )
    return (
        <Avatar
            data-feature-part="ViewWriterAvatarFrame"
            title={`${label} (write access)`}
            className="size-5 -ml-2"
        >
            <AvatarImage src={resolvedSrc} alt={label} />
            <AvatarFallback>{label.slice(0, 2).toUpperCase()}</AvatarFallback>
        </Avatar>
    )
}

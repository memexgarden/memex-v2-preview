import type { ExtUIContextType } from '@/ui-scripts/types'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import { UserProfileIdentity } from '@/features/core/ui/components/user-profile-identity'
import { ProfileCard } from '@/features/profile-card/common-exports'
import {
    getMemexUserAvatarUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    useResolvedImageCandidateWithBgModules,
    useUICapabilities,
} from '@/ui-scripts/ui-capabilities'
import { AnnotationAuthorIdentityLogic } from './view-logic'

export function buildPublicProfileFallbackFromUserRecord(params: {
    userId: string
    value: unknown
}): PublicUserProfile | null {
    if (
        params.value == null ||
        typeof params.value !== 'object' ||
        !('name' in params.value)
    ) {
        return null
    }
    const name = (
        params.value as {
            name?: unknown
        }
    ).name
    return {
        userId: params.userId,
        name: typeof name === 'string' ? name : null,
        bio: null,
        socials: {
            memex: null,
            x_com: null,
            website: null,
            facebook: null,
            reddit: null,
            tiktok: null,
            instagram: null,
            substack: null,
            youtube: null,
            other: [],
        },
    }
}

export function AnnotationAuthorIdentity(props: {
    userId: string
    profileLogic?: Pick<
        ExtUIContextType['globalLogic'],
        'state' | 'loadPublicUserProfileById'
    >
    fallbackName: string
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig?: ImageUrlRuntimeConfig
}) {
    const { SourceIcon } = useUICapabilities().icons
    const normalizedUserId = props.userId.trim()
    const cachedProfile = normalizedUserId
        ? props.profileLogic?.state.publicUserProfilesById[normalizedUserId]
        : undefined
    const { logic, state } = useLogic({
        LogicClass: AnnotationAuthorIdentityLogic,
        deps: {
            userId: normalizedUserId,
            cachedProfile,
            profileLookup: props.profileLogic,
        },
    })
    const resolvedProfile = cachedProfile ?? logic.getLoadedProfile(state)
    const profileCache =
        resolvedProfile && normalizedUserId
            ? {
                  [normalizedUserId]: resolvedProfile,
              }
            : {}
    const { resolvedSrc } = useResolvedImageCandidateWithBgModules(
        props.runtimeConfig != null
            ? getMemexUserAvatarUrl(normalizedUserId, props.runtimeConfig)
            : undefined,
        props.bgModules,
        {
            maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
        },
    )
    return (
        <UserProfileIdentity
            userId={normalizedUserId}
            cache={profileCache}
            requestProfile={
                props.profileLogic == null ? undefined : logic.requestProfile
            }
            fallbackName={resolvedProfile?.name?.trim() || props.fallbackName}
            avatarSrc={resolvedSrc}
            useDefaultAvatarSrc={false}
            componentsToShow={['avatar', 'displayName']}
            enablePopup={true}
            renderProfileCard={(profile) => (
                <ProfileCard {...profile} SourceIcon={SourceIcon} />
            )}
            className="inline-flex items-center justify-center self-start w-fit max-w-full mt-3 ml-3"
        />
    )
}

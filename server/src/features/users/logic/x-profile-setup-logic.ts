import { getMemexUserAvatarAssetPath } from '~/utils/user-avatar-url'
import { Logic } from '@app/common/features/core/logic/logic'
import type {
    UserDoc,
    UserTwitterProfileMetadata,
} from '@app/common/features/users/types'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import type { BackendServicesModules } from '../../../services/types'
import type { BackendStorageModules } from '../../../storage/types'
import type {
    SyncXProfileInput,
    SyncXProfileOutput,
} from '@app/common/features/users/cloud-functions/types'
import type {
    ApplyXProfileSetupInput,
    ApplyXProfileSetupOutput,
    LinkedXIdentityProfile,
} from '../types'
import type { ResolveUserXApiAccess } from '../../twitter/types'
import { UserBannerPlugin } from './user-banner-plugin'
import {
    emptyXIdentityProfile,
    getHighQualityXProfileImageUrl,
    getLatestLinkedXIdentityProfile,
    getLinkedXIdentityProfilesFromAdminUser,
    normalizeText,
} from '../utils/x-identity-profile'

const MAX_MEMEX_HANDLE_ATTEMPTS = 100
const TCO_URL_PATTERN = /https?:\/\/(?:www\.)?t\.co\/[A-Za-z0-9_-]+/gi

type XProfileSetupDeps = {
    storage: Pick<
        BackendStorageModules,
        'user' | 'users' | 'twitterCredentials'
    >
    services: Pick<
        BackendServicesModules,
        'authAdmin' | 'logger' | 'twitter' | 'users' | 'xOwnKeys'
    >
    resolveUserXApiAccess: ResolveUserXApiAccess
    getServerTimestamp: () => number
}

async function fetchLinkedXIdentityProfile(
    userId: string,
    deps: XProfileSetupDeps,
): Promise<LinkedXIdentityProfile | null> {
    const { user: adminUser, error } =
        await deps.services.authAdmin.getUserById(userId)
    if (error) {
        throw error
    }
    return getLatestLinkedXIdentityProfile(
        getLinkedXIdentityProfilesFromAdminUser(adminUser),
    )
}

async function fetchPublicXProfile(
    params: {
        userId: string
        twitterHandle?: string | null
        twitterUserId?: string | null
    },
    deps: XProfileSetupDeps,
    options: {
        throwOnError?: boolean
    } = {},
): Promise<LinkedXIdentityProfile> {
    const twitterHandle = normalizeTwitterHandle(params.twitterHandle)
    const twitterUserId = normalizeText(params.twitterUserId)
    if (!twitterHandle && !twitterUserId) {
        return emptyXIdentityProfile()
    }

    try {
        const access = await deps.resolveUserXApiAccess({
            twitterCredentials: deps.storage.twitterCredentials,
            xOwnKeys: deps.services.xOwnKeys,
            userId: params.userId,
        })
        const bearer =
            access.source === 'own_keys'
                ? { bearerToken: access.keys.bearerToken }
                : undefined
        const profile = twitterHandle
            ? await deps.services.twitter.fetchPublicXUserProfileByUsername(
                  twitterHandle,
                  bearer,
              )
            : await deps.services.twitter.fetchPublicXUserProfileByUserId(
                  twitterUserId ?? '',
                  bearer,
              )
        return {
            bio: normalizeText(profile.description),
            displayName: normalizeText(profile.name),
            twitterHandle: normalizeTwitterHandle(profile.username),
            twitterUserId: normalizeText(profile.id),
            profileImageUrl: getHighQualityXProfileImageUrl(
                profile.profileImageUrl,
            ),
            profileBannerUrl: normalizeText(profile.profileBannerUrl),
        }
    } catch (error) {
        if (options.throwOnError) {
            throw error
        }

        deps.services.logger.error('Failed to fetch public X profile', {
            error,
        })
        return emptyXIdentityProfile({
            twitterHandle,
            twitterUserId,
        })
    }
}

function mergeXProfiles(
    primary: LinkedXIdentityProfile,
    fallback: LinkedXIdentityProfile | null,
): LinkedXIdentityProfile {
    return {
        bio: primary.bio ?? fallback?.bio ?? null,
        displayName: primary.displayName ?? fallback?.displayName ?? null,
        twitterHandle: primary.twitterHandle ?? fallback?.twitterHandle ?? null,
        twitterUserId: primary.twitterUserId ?? fallback?.twitterUserId ?? null,
        profileImageUrl:
            primary.profileImageUrl ?? fallback?.profileImageUrl ?? null,
        profileBannerUrl:
            primary.profileBannerUrl ?? fallback?.profileBannerUrl ?? null,
    }
}

async function resolveTcoUrlsInXBio(
    bio: string | null,
    deps: XProfileSetupDeps,
): Promise<string | null> {
    if (!bio) {
        return bio
    }

    const urls = Array.from(new Set(bio.match(TCO_URL_PATTERN) ?? []))
    if (urls.length === 0) {
        return bio
    }

    const resolvedUrls = new Map<string, string>()
    await Promise.all(
        urls.map(async (url) => {
            try {
                resolvedUrls.set(
                    url,
                    await deps.services.twitter.resolveTcoUrl(url),
                )
            } catch (error) {
                deps.services.logger.error('Failed to resolve X bio t.co URL', {
                    error,
                })
                resolvedUrls.set(url, url)
            }
        }),
    )

    return bio.replace(TCO_URL_PATTERN, (url) => resolvedUrls.get(url) ?? url)
}

async function resolveXProfileBioUrls(
    profile: LinkedXIdentityProfile | null,
    deps: XProfileSetupDeps,
): Promise<LinkedXIdentityProfile | null> {
    if (!profile?.bio) {
        return profile
    }

    return {
        ...profile,
        bio: await resolveTcoUrlsInXBio(profile.bio, deps),
    }
}

async function resolveXProfile(
    input: ApplyXProfileSetupInput,
    deps: XProfileSetupDeps,
): Promise<LinkedXIdentityProfile | null> {
    const providerToken = normalizeText(input.providerToken)
    const inputTwitterHandle = normalizeTwitterHandle(input.twitterHandle)
    const inputTwitterUserId = normalizeText(input.twitterUserId)

    if (providerToken) {
        const authenticatedProfile =
            await deps.services.twitter.fetchAuthenticatedUserProfile({
                accessToken: providerToken,
            })
        const profile: LinkedXIdentityProfile = {
            bio: normalizeText(authenticatedProfile.description),
            displayName: normalizeText(authenticatedProfile.name),
            twitterHandle: normalizeTwitterHandle(
                authenticatedProfile.username,
            ),
            twitterUserId: normalizeText(authenticatedProfile.id),
            profileImageUrl: getHighQualityXProfileImageUrl(
                authenticatedProfile.profileImageUrl,
            ),
            profileBannerUrl: normalizeText(
                authenticatedProfile.profileBannerUrl,
            ),
        }

        if (
            profile.twitterHandle &&
            (!profile.bio ||
                !profile.displayName ||
                !profile.profileImageUrl ||
                !profile.profileBannerUrl)
        ) {
            const publicProfile = await fetchPublicXProfile(
                { userId: input.userId, twitterHandle: profile.twitterHandle },
                deps,
            )
            return mergeXProfiles(profile, publicProfile)
        }

        return profile
    }

    if (inputTwitterHandle || inputTwitterUserId) {
        return fetchPublicXProfile(
            {
                userId: input.userId,
                twitterHandle: inputTwitterHandle,
                twitterUserId: inputTwitterUserId,
            },
            deps,
            { throwOnError: input.requireFetchedProfile },
        )
    }

    const linkedProfile = await fetchLinkedXIdentityProfile(input.userId, deps)
    if (!linkedProfile) {
        return null
    }

    const publicProfile = await fetchPublicXProfile(
        {
            userId: input.userId,
            twitterHandle: linkedProfile.twitterHandle,
            twitterUserId: linkedProfile.twitterUserId,
        },
        deps,
    )

    return mergeXProfiles(publicProfile, linkedProfile)
}

async function replaceUserAvatarFromXProfileImage(
    userId: string,
    profileImageUrl: string | null,
    deps: XProfileSetupDeps,
): Promise<void> {
    if (!profileImageUrl) {
        return
    }

    const path = getMemexUserAvatarAssetPath(userId)
    try {
        const { bytes, mimeType } =
            await deps.services.users.fetchRemoteXAvatarImage(profileImageUrl)

        if (await deps.storage.users.hasUserImageAsset(path)) {
            let backupIndex = 1
            let backupPath = `${path}_${backupIndex}`
            while (await deps.storage.users.hasUserImageAsset(backupPath)) {
                backupIndex += 1
                backupPath = `${path}_${backupIndex}`
            }

            await deps.storage.users.moveUserImageAsset(path, backupPath)
        }

        await deps.storage.users.uploadUserImageAsset({
            path,
            bytes,
            contentType: mimeType,
        })
    } catch (error) {
        deps.services.logger.error(
            'Failed to store X profile image as user avatar',
            { error },
        )
    }
}

async function resolveAvailableMemexHandle(
    params: {
        twitterHandle: string
        currentUserId: string
    },
    deps: XProfileSetupDeps,
): Promise<string | null> {
    for (let index = 0; index < MAX_MEMEX_HANDLE_ATTEMPTS; index += 1) {
        const candidate =
            index === 0
                ? params.twitterHandle
                : `${params.twitterHandle}_${index}`
        if (
            await deps.storage.user.isMemexHandleAvailable({
                handle: candidate,
                currentUserId: params.currentUserId,
            })
        ) {
            return candidate
        }
    }

    return null
}

async function loadCurrentUserForMissingProfileUpdates(
    input: ApplyXProfileSetupInput,
    deps: XProfileSetupDeps,
): Promise<UserDoc | null> {
    if (
        !input.assignMemexHandleIfMissing &&
        !input.assignDisplayNameIfMissing
    ) {
        return null
    }

    return deps.storage.user.getUser(input.userId)
}

async function resolveMissingMemexHandleUpdate(
    input: ApplyXProfileSetupInput,
    profile: LinkedXIdentityProfile,
    currentUser: UserDoc | null,
    deps: XProfileSetupDeps,
): Promise<string | null> {
    if (!input.assignMemexHandleIfMissing || !profile.twitterHandle) {
        return null
    }

    if (normalizeText(currentUser?.memexHandle)) {
        return null
    }

    return resolveAvailableMemexHandle(
        {
            twitterHandle: profile.twitterHandle,
            currentUserId: input.userId,
        },
        deps,
    )
}

function resolveMissingDisplayNameUpdate(
    input: ApplyXProfileSetupInput,
    profile: LinkedXIdentityProfile,
    currentUser: UserDoc | null,
): string | null {
    if (!input.assignDisplayNameIfMissing || !profile.displayName) {
        return null
    }
    if (normalizeText(currentUser?.name)) {
        return null
    }

    return profile.displayName
}

function buildTwitterProfileMetadata(
    profile: LinkedXIdentityProfile,
): UserTwitterProfileMetadata {
    return {
        handle: profile.twitterHandle,
        displayName: profile.displayName,
        userId: profile.twitterUserId,
        bio: profile.bio,
        profilePictureUrl: profile.profileImageUrl,
        ...(profile.profileBannerUrl
            ? { profileBannerUrl: profile.profileBannerUrl }
            : {}),
    }
}

export class XProfileSetupLogic extends Logic<
    XProfileSetupDeps,
    Record<string, never>,
    never,
    { banner: UserBannerPlugin }
> {
    constructor(deps: XProfileSetupDeps) {
        super({
            deps,
            initialState: {},
            plugins: {
                banner: ({ storage }) =>
                    new UserBannerPlugin({ storage: storage.users }),
            },
        })
    }

    async sync({
        input,
        userId,
    }: {
        input: SyncXProfileInput
        userId: string | null
    }): Promise<SyncXProfileOutput> {
        if (!userId) {
            throw new Error('User must be authenticated')
        }

        const result = await this.applyProfile(
            {
                userId,
                providerToken: normalizeText(input.providerToken),
                assignMemexHandleIfMissing: true,
                assignDisplayNameIfMissing: true,
                requireProfileIdentifier: true,
            },
            this.deps.getServerTimestamp,
        )

        if (!result) {
            throw new Error('Missing linked X profile metadata')
        }

        return {
            profile: {
                bio: result.profile.bio,
                twitterHandle: result.profile.twitterHandle,
                profileImageUrl: result.profile.profileImageUrl,
                profileBannerUrl: result.profile.profileBannerUrl,
            },
        }
    }

    apply(
        input: ApplyXProfileSetupInput,
    ): Promise<ApplyXProfileSetupOutput | null> {
        return this.applyProfile(input)
    }

    private async applyProfile(
        input: ApplyXProfileSetupInput,
        getServerTimestamp?: () => number,
    ): Promise<ApplyXProfileSetupOutput | null> {
        const deps = this.deps
        const profile = await resolveXProfileBioUrls(
            await resolveXProfile(input, deps),
            deps,
        )
        if (
            !profile?.twitterHandle &&
            !profile?.twitterUserId &&
            !profile?.bio
        ) {
            if (input.requireProfileIdentifier) {
                throw new Error('Missing linked X profile metadata')
            }

            return null
        }

        const currentUser = await loadCurrentUserForMissingProfileUpdates(
            input,
            deps,
        )
        const assignedMemexHandle = await resolveMissingMemexHandleUpdate(
            input,
            profile,
            currentUser,
            deps,
        )
        const assignedDisplayName = resolveMissingDisplayNameUpdate(
            input,
            profile,
            currentUser,
        )
        const updates: Partial<UserDoc> = {
            bio: profile.bio,
            twitterHandle: profile.twitterHandle,
            twitterUserId: profile.twitterUserId,
            twitterProfile: buildTwitterProfileMetadata(profile),
        }
        if (assignedMemexHandle) {
            updates.memexHandle = assignedMemexHandle
        }
        if (assignedDisplayName) {
            updates.name = assignedDisplayName
        }

        await deps.storage.user.updateUser(input.userId, updates)
        await replaceUserAvatarFromXProfileImage(
            input.userId,
            profile.profileImageUrl,
            deps,
        )
        await this.replaceUserBanner({
            userId: input.userId,
            profileBannerUrl: profile.profileBannerUrl,
            getServerTimestamp,
        })

        return {
            profile,
            assignedMemexHandle,
        }
    }

    private async replaceUserBanner({
        userId,
        profileBannerUrl,
        getServerTimestamp,
    }: {
        userId: string
        profileBannerUrl: string | null
        getServerTimestamp?: () => number
    }): Promise<void> {
        try {
            const now = getServerTimestamp?.()
            if (!profileBannerUrl) {
                return
            }

            const { bytes, mimeType } =
                await this.deps.services.users.fetchRemoteXBannerImage(
                    profileBannerUrl,
                )
            await this.plugins.banner.upload({
                userId,
                bytes,
                mimeType,
                backupExisting: true,
                now,
            })
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to store X profile banner as user banner',
                { error },
            )
        }
    }
}

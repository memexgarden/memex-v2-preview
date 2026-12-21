import type { CurrentUserBootBundle } from '@app/common/features/users/types'
import type { CommonDataClient } from '@app/common/storage/database-client-types'
import { mapLibraryResourceSnapshot } from '@app/common/utils/library-resource-snapshot'
import {
    CURRENT_USER_BOOT_BUNDLE_RPC,
    buildCurrentUserBootBundleRpcArgs,
} from '..'
import type {
    mapPageUserProfile,
    mapPublicProfileRowToPublicUserProfile,
    PageUserProfileRpcRow,
    UserPublicProfileRow,
} from './index'
import {
    getTwitterHandleFromPublicProfileMetadata,
    getTwitterUserIdFromPublicProfileMetadata,
    mapUserPublicProfileSocialLinks,
    normalizeUserTwitterProfileMetadata,
} from './public-profile-metadata'

type CurrentUserBootBundleRpcPayload = {
    userId?: unknown
    profile?: PageUserProfileRpcRow | null
    publicProfile?: UserPublicProfileRow | null
    libraryResources?: unknown
}

export async function loadCurrentUserBootBundle(params: {
    storage: CommonDataClient
    mapProfile: typeof mapPageUserProfile
    mapPublicProfile: typeof mapPublicProfileRowToPublicUserProfile
}): Promise<CurrentUserBootBundle> {
    const { storage, mapProfile, mapPublicProfile } = params
    // The boot script sends a byte-identical request, which this call
    // takes over at the fetch level, so the arguments must not change.
    const { data, error } = await storage.rpc(
        CURRENT_USER_BOOT_BUNDLE_RPC,
        buildCurrentUserBootBundleRpcArgs(),
    )

    if (error) throw error

    const payload = (data ?? {}) as CurrentUserBootBundleRpcPayload
    const publicProfileRow = payload.publicProfile ?? null
    const pageProfile = mapProfile(payload.profile)
    const twitterUserId = publicProfileRow
        ? getTwitterUserIdFromPublicProfileMetadata(publicProfileRow.metadata)
        : null

    const userId = typeof payload.userId === 'string' ? payload.userId : ''

    return {
        userId,
        profile:
            pageProfile && publicProfileRow
                ? {
                      ...pageProfile,
                      name: publicProfileRow.display_name,
                      bio: publicProfileRow.bio,
                      memexHandle: publicProfileRow.memex_handle,
                      socialLinks: mapUserPublicProfileSocialLinks(
                          publicProfileRow.metadata,
                      ),
                      twitterHandle: getTwitterHandleFromPublicProfileMetadata(
                          publicProfileRow.metadata,
                      ),
                      twitterProfile: normalizeUserTwitterProfileMetadata(
                          publicProfileRow.metadata,
                      ),
                      // The page profile has no user_profiles.twitter_user_id,
                      // so an id missing here keeps the cached one.
                      ...(twitterUserId != null ? { twitterUserId } : {}),
                  }
                : pageProfile,
        publicProfile: publicProfileRow
            ? mapPublicProfile(publicProfileRow)
            : null,
        libraryResources: mapLibraryResourceSnapshot(payload.libraryResources, {
            userId,
        }),
    }
}

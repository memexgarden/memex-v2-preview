import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import type { UserDoc } from '@app/common/features/users/types'

export function mapUserDocToPublicProfile(user: UserDoc): PublicUserProfile {
    return {
        userId: user.id,
        name: user.name ?? null,
        bio: user.bio ?? null,
        socials: {
            memex: user.memexHandle ?? null,
            x_com: user.twitterHandle ?? null,
            website: user.socialLinks?.website ?? null,
            facebook: user.socialLinks?.facebook ?? null,
            reddit: user.socialLinks?.reddit ?? null,
            tiktok: user.socialLinks?.tiktok ?? null,
            instagram: user.socialLinks?.instagram ?? null,
            substack: user.socialLinks?.substack ?? null,
            youtube: user.socialLinks?.youtube ?? null,
            other: user.socialLinks?.other ?? [],
        },
    }
}

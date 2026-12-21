import type {
    UpdateUserProfileInput,
    UpdateUserProfileOutput,
} from '@app/common/features/users/cloud-functions/types'
import {
    DEFAULT_USER_PROFILE_SOCIAL_LINKS,
    type UserDoc,
    type UserProfileSocialLinks,
} from '@app/common/features/users/types'
import { isLifetimeBillingPlan } from '@app/common/features/entitlements/plan-catalog'
import type { BackendStorageModules } from '~/storage/types'

function normalizeDisplayName(displayName: unknown): string | null {
    if (typeof displayName !== 'string') {
        return null
    }

    const trimmed = displayName.trim()
    return trimmed.length > 0 ? trimmed : null
}

function normalizeBio(bio: unknown): string | null {
    if (typeof bio !== 'string') {
        return null
    }

    const trimmed = bio.trim()
    return trimmed.length > 0 ? trimmed : null
}

function normalizeNullableString(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

function validateMemexHandleForProfileUpdate(
    memexHandle: string | null,
    user: UserDoc | null,
): void {
    if (!memexHandle) {
        return
    }

    if (!/^[A-Za-z0-9._~-]+$/.test(memexHandle)) {
        throw new Error(
            'Handles may contain letters, numbers, hyphens, underscores, periods, and tildes.',
        )
    }

    if (memexHandle.length <= 3) {
        throw new Error('Handles with 1-3 characters are not available yet.')
    }

    if (
        memexHandle.length <= 5 &&
        !isLifetimeBillingPlan(user?.entitlements?.currentPlanId)
    ) {
        throw new Error(
            'Handles with 4 or 5 characters require a lifetime plan.',
        )
    }
}

function normalizeSocialLinks(
    socialLinks: UpdateUserProfileInput['socialLinks'],
): UserProfileSocialLinks {
    return {
        website: normalizeNullableString(socialLinks?.website),
        facebook: normalizeNullableString(socialLinks?.facebook),
        reddit: normalizeNullableString(socialLinks?.reddit),
        tiktok: normalizeNullableString(socialLinks?.tiktok),
        instagram: normalizeNullableString(socialLinks?.instagram),
        substack: normalizeNullableString(socialLinks?.substack),
        youtube: normalizeNullableString(socialLinks?.youtube),
        other: Array.isArray(socialLinks?.other)
            ? socialLinks.other
                  .map((link) => normalizeNullableString(link))
                  .filter((link): link is string => link != null)
            : [],
    }
}

export class UpdateUserProfileLogic {
    constructor(
        private readonly deps: {
            storage: Pick<BackendStorageModules, 'user'>
        },
    ) {}

    async execute({
        input,
        userId,
    }: {
        input: UpdateUserProfileInput
        userId: string | null
    }): Promise<UpdateUserProfileOutput> {
        const { storage } = this.deps
        if (!userId) {
            throw new Error('User must be authenticated')
        }

        const updates: Partial<UserDoc> = {}
        if (Object.prototype.hasOwnProperty.call(input, 'displayName')) {
            updates.name = normalizeDisplayName(input.displayName)
        }
        if (Object.prototype.hasOwnProperty.call(input, 'bio')) {
            updates.bio = normalizeBio(input.bio)
        }
        if (Object.prototype.hasOwnProperty.call(input, 'memexHandle')) {
            const memexHandle = normalizeNullableString(input.memexHandle)
            const currentProfile =
                await storage.user.getUserWithPublicProfile(userId)
            validateMemexHandleForProfileUpdate(memexHandle, currentProfile)
            updates.memexHandle = memexHandle
        }
        if (Object.prototype.hasOwnProperty.call(input, 'socialLinks')) {
            updates.socialLinks = normalizeSocialLinks(input.socialLinks)
        }

        await storage.user.updateUser(userId, updates)

        const profile = await storage.user.getUserWithPublicProfile(userId)
        if (!profile) {
            throw new Error('Updated user profile not found')
        }

        return {
            profile: {
                name: profile.name,
                bio: profile.bio ?? null,
                memexHandle: profile.memexHandle ?? null,
                socialLinks:
                    profile.socialLinks ?? DEFAULT_USER_PROFILE_SOCIAL_LINKS,
            },
        }
    }
}

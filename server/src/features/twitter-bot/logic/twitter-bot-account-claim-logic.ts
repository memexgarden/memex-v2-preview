import type { User } from '@supabase/supabase-js'
import type {
    SearchWorkflow,
    UserInitializationWorkflow,
} from '../../../functions/types'
import type { UserDoc } from '@app/common/features/users/types'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import type {
    ClaimTwitterBotAccountInput,
    ClaimTwitterBotAccountResult,
    TwitterBotBackendDeps,
} from '../types'
import { isTwitterBotPlaceholderEmail } from '../utils/placeholder-email'

type TwitterBotClaimDeps = {
    storage: Pick<
        TwitterBotBackendDeps['storage'],
        'pageInteractions' | 'searchQdrant' | 'twitterBot' | 'user'
    >
    services: Pick<
        TwitterBotBackendDeps['services'],
        'authAdmin' | 'backendSentry'
    >
    initializeUser(
        input: Omit<
            Parameters<UserInitializationWorkflow['initializeUser']>[0],
            'storage' | 'services'
        >,
    ): ReturnType<UserInitializationWorkflow['initializeUser']>
    collectUserSearchIndexTargets(
        userId: string,
    ): ReturnType<SearchWorkflow['collectUserSearchIndexTargets']>
    syncDeletedUserSearchIndex(
        params: Omit<
            Parameters<SearchWorkflow['syncDeletedUserSearchIndex']>[0],
            'deps'
        >,
    ): Promise<void>
}

type TwitterIdentity = {
    twitterUserId: string
    twitterHandle: string | null
    email: string | null
    displayName: string | null
    bio: string | null
    profilePictureUrl: string | null
}

const MEMEX_PLACEHOLDER_EMAIL_DOMAIN = 'memex.garden'

function normalizeString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

function getTwitterIdentity(user: User): TwitterIdentity | null {
    for (const identity of user.identities ?? []) {
        const identityWithProviderId = identity as typeof identity & {
            provider_id?: unknown
        }
        const provider = normalizeString(identity.provider)?.toLowerCase()
        if (provider !== 'twitter' && provider !== 'x') {
            continue
        }

        const identityData =
            identity.identity_data && typeof identity.identity_data === 'object'
                ? (identity.identity_data as Record<string, unknown>)
                : {}
        const twitterUserId =
            normalizeString(identityWithProviderId.provider_id) ??
            normalizeString(identity.id) ??
            normalizeString(identityData.user_id) ??
            normalizeString(identityData.sub)
        if (!twitterUserId) {
            continue
        }

        const twitterHandle =
            normalizeString(identityData.username) ??
            normalizeString(identityData.user_name) ??
            normalizeString(identityData.preferred_username) ??
            normalizeString(identityData.screen_name)

        return {
            twitterUserId,
            twitterHandle,
            email: normalizeString(identityData.email),
            displayName:
                normalizeString(identityData.name) ??
                normalizeString(identityData.full_name) ??
                normalizeString(identityData.display_name),
            bio:
                normalizeString(identityData.description) ??
                normalizeString(identityData.bio),
            profilePictureUrl:
                normalizeString(identityData.profile_image_url) ??
                normalizeString(identityData.avatar_url) ??
                normalizeString(identityData.picture),
        }
    }

    return null
}

function getTwitterIdentityUserUpdate(
    identity: TwitterIdentity,
    isTwitterBotPlaceholder: boolean,
): Partial<UserDoc> {
    return {
        twitterUserId: identity.twitterUserId,
        twitterHandle: identity.twitterHandle,
        twitterProfile: {
            handle: identity.twitterHandle,
            displayName: identity.displayName,
            userId: identity.twitterUserId,
            bio: identity.bio,
            profilePictureUrl: identity.profilePictureUrl,
        },
        isTwitterBotPlaceholder,
    }
}

function isMemexPlaceholderEmail(email: string | null | undefined): boolean {
    const normalizedEmail = email?.trim().toLowerCase()
    return Boolean(
        normalizedEmail?.endsWith(`@${MEMEX_PLACEHOLDER_EMAIL_DOMAIN}`),
    )
}

function isClaimableTwitterPlaceholder(user: UserDoc): boolean {
    return (
        user.isTwitterBotPlaceholder === true ||
        isTwitterBotPlaceholderEmail(user.email)
    )
}

function getTwitterEmailUserUpdate(params: {
    authUser: User
    currentProfile: UserDoc
    identity: TwitterIdentity
}): Partial<UserDoc> {
    if (!isMemexPlaceholderEmail(params.currentProfile.email)) {
        return {}
    }

    const twitterEmail =
        params.identity.email ?? normalizeString(params.authUser.email)
    if (!twitterEmail || isMemexPlaceholderEmail(twitterEmail)) {
        return {}
    }

    return { email: twitterEmail }
}

async function resolvePlaceholderUser(params: {
    deps: TwitterBotClaimDeps
    currentUserId: string
    twitterUserId: string
    twitterHandle: string | null
}): Promise<UserDoc | null> {
    const placeholderByUserId =
        await params.deps.storage.user.getUserByTwitterUserId(
            params.twitterUserId,
        )
    if (
        placeholderByUserId &&
        placeholderByUserId.id !== params.currentUserId &&
        isClaimableTwitterPlaceholder(placeholderByUserId)
    ) {
        return placeholderByUserId
    }

    const normalizedTwitterHandle = normalizeTwitterHandle(params.twitterHandle)
    if (!normalizedTwitterHandle) {
        return null
    }

    const usersByHandle =
        await params.deps.storage.user.getUsersByTwitterHandle(
            normalizedTwitterHandle,
        )
    return (
        usersByHandle.find(
            (candidate) =>
                candidate.id !== params.currentUserId &&
                isClaimableTwitterPlaceholder(candidate) &&
                // A stored id that differs means the handle has changed hands.
                !candidate.twitterUserId,
        ) ?? null
    )
}

async function ensureCurrentProfile(
    deps: TwitterBotClaimDeps,
    user: User,
): Promise<UserDoc> {
    const existingProfile = await deps.storage.user.getUser(user.id)
    if (existingProfile) {
        return existingProfile
    }

    const metadata = user.user_metadata ?? {}
    await deps.initializeUser({
        email: user.email ?? `${user.id}@memex.garden`,
        userId: user.id,
        now: Date.now(),
        name:
            normalizeString(metadata.full_name) ??
            normalizeString(metadata.name) ??
            undefined,
        picture:
            normalizeString(metadata.avatar_url) ??
            normalizeString(metadata.picture),
    })

    const createdProfile = await deps.storage.user.getUser(user.id)
    if (!createdProfile) {
        throw new Error('Failed to initialize current user profile')
    }
    return createdProfile
}

async function executeTwitterBotAccountClaim(
    {
        payload,
        userId,
    }: {
        payload: ClaimTwitterBotAccountInput
        userId: string | null
    },
    deps: TwitterBotClaimDeps,
): Promise<ClaimTwitterBotAccountResult> {
    if (!userId) {
        throw new Error('Authentication required')
    }

    const { user, error } = await deps.services.authAdmin.getUserById(userId)
    if (error) {
        throw error
    }
    if (!user) {
        throw new Error('Authenticated user not found')
    }

    const currentProfile = await ensureCurrentProfile(deps, user)
    const identity = getTwitterIdentity(user)
    if (!identity) {
        throw new Error('Authenticated user has no linked Twitter identity')
    }

    const expectedTwitterHandle = normalizeTwitterHandle(
        payload.expectedTwitterHandle,
    )
    const actualTwitterHandle = normalizeTwitterHandle(identity.twitterHandle)

    if (
        expectedTwitterHandle &&
        actualTwitterHandle !== expectedTwitterHandle
    ) {
        await deps.storage.user.updateUser(user.id, {
            ...getTwitterIdentityUserUpdate(identity, false),
            ...getTwitterEmailUserUpdate({
                authUser: user,
                currentProfile,
                identity,
            }),
        })

        return {
            claimed: false,
            twitterUserId: identity.twitterUserId,
            twitterHandle: identity.twitterHandle,
            placeholderUserId: null,
            reason: 'handle-mismatch',
        }
    }

    const placeholderUser = await resolvePlaceholderUser({
        deps,
        currentUserId: user.id,
        twitterUserId: identity.twitterUserId,
        twitterHandle: identity.twitterHandle,
    })
    if (!placeholderUser) {
        await deps.storage.user.updateUser(user.id, {
            ...getTwitterIdentityUserUpdate(identity, false),
            ...getTwitterEmailUserUpdate({
                authUser: user,
                currentProfile,
                identity,
            }),
        })

        return {
            claimed: false,
            twitterUserId: identity.twitterUserId,
            twitterHandle: identity.twitterHandle,
            placeholderUserId: null,
        }
    }

    const placeholderLibraryRows =
        await deps.storage.twitterBot.listPlaceholderLibraryEntries(
            placeholderUser.id,
        )

    const libraryIdMap = new Map<string, string>()
    const contentIdByPlaceholderLibraryId = new Map<string, string>()
    const placeholderLibraryById = new Map(
        (placeholderLibraryRows ?? []).map((row) => [row.id, row]),
    )

    for (const row of placeholderLibraryRows ?? []) {
        const saveResult =
            await deps.storage.pageInteractions.saveUserLibraryEntry({
                userId: user.id,
                contentEntityId: row.content_id,
                now: row.created_at
                    ? new Date(row.created_at).getTime()
                    : Date.now(),
            })
        libraryIdMap.set(row.id, saveResult.libraryId)
        contentIdByPlaceholderLibraryId.set(row.id, row.content_id)
    }

    const placeholderLibraryIds = [...libraryIdMap.keys()]
    const placeholderContentIds = [
        ...new Set(contentIdByPlaceholderLibraryId.values()),
    ]
    const currentLibraryIdByContentId = new Map<string, string>()
    for (const [placeholderLibraryId, currentLibraryId] of libraryIdMap) {
        const contentId =
            contentIdByPlaceholderLibraryId.get(placeholderLibraryId)
        if (contentId) {
            currentLibraryIdByContentId.set(contentId, currentLibraryId)
        }
    }

    if (placeholderContentIds.length > 0) {
        const placeholderTags =
            await deps.storage.twitterBot.listPlaceholderContentTags(
                placeholderUser.id,
                placeholderContentIds,
            )

        if (placeholderTags?.length) {
            const tagIds = Array.from(
                new Set(placeholderTags.map((tag) => tag.tag_id)),
            )
            const attachedTags =
                await deps.storage.twitterBot.listPlaceholderTags(
                    placeholderUser.id,
                    tagIds,
                )

            const tagIdMap = new Map<string, string>()
            for (const tag of attachedTags ?? []) {
                const existingCurrentTag =
                    await deps.storage.twitterBot.findUserTag({
                        userId: user.id,
                        name: tag.name,
                        specialType: tag.special_type,
                    })
                const existingCurrentTagId = existingCurrentTag?.id ?? null

                if (existingCurrentTagId) {
                    tagIdMap.set(tag.id, existingCurrentTagId)
                    continue
                }

                await deps.storage.twitterBot.transferTagToUser({
                    tagId: tag.id,
                    currentUserId: placeholderUser.id,
                    nextUserId: user.id,
                })

                tagIdMap.set(tag.id, tag.id)
            }

            await deps.storage.twitterBot.upsertContentEntityTags(
                placeholderTags.flatMap((tag) => {
                    const nextTagId = tagIdMap.get(tag.tag_id)
                    const currentLibraryId = currentLibraryIdByContentId.get(
                        tag.content_entity_id,
                    )
                    if (!nextTagId || !currentLibraryId) {
                        return []
                    }
                    return [
                        {
                            user_library_id: currentLibraryId,
                            user_id: user.id,
                            content_entity_id: tag.content_entity_id,
                            tag_id: nextTagId,
                        },
                    ]
                }),
            )
        }
    }

    const placeholderMentions =
        await deps.storage.twitterBot.listMentionsByUser(placeholderUser.id)

    for (const mention of placeholderMentions ?? []) {
        const resolveLibraryId = async (
            oldLibraryId: string | null,
        ): Promise<string | null> => {
            if (!oldLibraryId) {
                return null
            }

            const mappedLibraryId = libraryIdMap.get(oldLibraryId)
            if (mappedLibraryId) {
                return mappedLibraryId
            }

            const contentId =
                placeholderLibraryById.get(oldLibraryId)?.content_id
            if (!contentId) {
                return null
            }

            return (
                (await deps.storage.pageInteractions.findLibraryEntryId(
                    contentId,
                    user.id,
                )) ?? null
            )
        }

        await deps.storage.twitterBot.updateMentionOwnership({
            mentionId: mention.id,
            userId: user.id,
            targetUserLibraryId: await resolveLibraryId(
                mention.target_user_library_id,
            ),
            replyUserLibraryId: await resolveLibraryId(
                mention.reply_user_library_id,
            ),
        })
    }

    const placeholderSearchIndexTargets = deps.storage.searchQdrant
        ? await deps.collectUserSearchIndexTargets(placeholderUser.id)
        : null

    await deps.storage.user.deleteUserData(placeholderUser.id)
    await deps.services.authAdmin.deleteUser(placeholderUser.id)

    await deps.storage.user.updateUser(user.id, {
        ...getTwitterIdentityUserUpdate(identity, false),
        ...getTwitterEmailUserUpdate({
            authUser: user,
            currentProfile,
            identity,
        }),
    })

    if (placeholderSearchIndexTargets) {
        const ownedContentIdSet = new Set(
            placeholderSearchIndexTargets.ownedContentIds,
        )
        const libraryContentIds = [
            ...new Set([
                ...placeholderSearchIndexTargets.libraryContentIds,
                ...placeholderContentIds.filter(
                    (contentId) => !ownedContentIdSet.has(contentId),
                ),
            ]),
        ]
        try {
            await deps.syncDeletedUserSearchIndex({
                ownedContentIds: placeholderSearchIndexTargets.ownedContentIds,
                libraryContentIds,
            })
        } catch (syncError) {
            deps.services.backendSentry.captureException(syncError, {
                context: 'claim-twitter-bot-account:qdrant-sync',
                extras: {
                    userId: user.id,
                    placeholderUserId: placeholderUser.id,
                    ownedCount:
                        placeholderSearchIndexTargets.ownedContentIds.length,
                    libraryCount: libraryContentIds.length,
                },
            })
            throw syncError
        }
    }

    return {
        claimed: true,
        twitterUserId: identity.twitterUserId,
        twitterHandle: identity.twitterHandle,
        placeholderUserId: placeholderUser.id,
    }
}

/** Owns placeholder-account migration and authenticated profile reconciliation. */
export class TwitterBotAccountClaimLogic {
    constructor(private readonly deps: TwitterBotClaimDeps) {}

    execute(params: {
        payload: ClaimTwitterBotAccountInput
        userId: string | null
    }): Promise<ClaimTwitterBotAccountResult> {
        return executeTwitterBotAccountClaim(params, this.deps)
    }
}

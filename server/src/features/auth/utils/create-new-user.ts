import { getEnv, isEmulator, requireEnv } from '../../../utils/env'
import jwt from 'jsonwebtoken'
import { UserDoc } from '@app/common/features/users/types'
import {
    SPECIAL_TAG_TYPES,
    SPECIAL_TAG_TYPE_TO_NAME,
} from '@app/common/features/page-interactions/constants'
import { DEFAULT_SPACE_BETWEEN } from '@app/common/utils/item-ordering'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { createInitialOnboardingPath } from '@app/common/features/onboarding/utils'
import { BackendStorageModules } from '../../../storage/types'
import { BackendServicesModules } from '../../../services/types'
import type { User } from '@supabase/supabase-js'
import { getPublicAssetUrl } from '~/utils/image-url'
import type { BackgroundFunctionTaskTracker } from '../../../functions/types'
import type { UsersWorkflow } from '../../users/types'
import { NEW_USER_TRIAL_USAGE_BALANCE_MICROS } from '@app/common/features/entitlements/constants'
import type { GrantV1Subscriber } from '../../entitlements/types'

export interface InitializeUserInput {
    grantV1Subscriber: GrantV1Subscriber
    storage: BackendStorageModules
    services: BackendServicesModules
    email: string
    userId?: string
    now: number
    name?: string
    picture?: string | null
    password?: string
    likelyTimeZone?: string | null
    likelyTimeZoneSource?: string | null
    signupIpAddress?: string | null
    signupIpAddressSource?: string | null
    isClaimablePlaceholder?: boolean
    xProfileSetup?: {
        apply: UsersWorkflow['xProfileSetup']['apply']
        providerId?: string | null
        providerToken?: string | null
        twitterHandle?: string | null
        twitterUserId?: string | null
        runInline?: boolean
    }
    backgroundTaskTracker?: BackgroundFunctionTaskTracker
}

const ROOT_FOLDER_NAME = 'Root'
export const FEATUREBASE_ANONYMOUS_USER_NAME = 'Anonymous User'
const AVATAR_ASSET_BASE_PATH = 'images/avatars/memex'

function normalizeDisplayName(name?: string | null): string | null {
    const trimmedName = typeof name === 'string' ? name.trim() : ''
    return trimmedName.length > 0 ? trimmedName : null
}

const getDefaultEntitlements = (now: number): UserDoc['entitlements'] => ({
    createdAt: now,
    updatedAt: now,
    status: 'active',
    usageBalancePaygMicros: NEW_USER_TRIAL_USAGE_BALANCE_MICROS,
    usageBalanceSubscriptionMicros: 0,
})

const hasExistingEntitlements = (value: unknown): boolean => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    return Object.keys(value as Record<string, unknown>).length > 0
}

function normalizeRemoteAvatarUrl(value: string | null): string | null {
    const trimmedValue = value?.trim()
    if (!trimmedValue) {
        return null
    }

    try {
        const url = new URL(trimmedValue)
        return url.protocol === 'http:' || url.protocol === 'https:'
            ? url.toString()
            : null
    } catch {
        return null
    }
}

async function storeRemoteSignupAvatar(params: {
    service: BackendServicesModules['auth']
    storage: BackendStorageModules['auth']
    runtimeConfig: BackendServicesModules['runtimeConfig']
    userId: string
    picture: string | null
}): Promise<string | null> {
    const remoteAvatarUrl = normalizeRemoteAvatarUrl(params.picture)
    if (!remoteAvatarUrl) {
        return null
    }

    const { bytes, contentType } =
        await params.service.fetchSignupAvatar(remoteAvatarUrl)

    const assetPath = `${AVATAR_ASSET_BASE_PATH}/${params.userId}/avatar`
    await params.storage.uploadSignupAvatar({
        assetPath,
        bytes,
        contentType,
    })

    return getPublicAssetUrl(
        {
            path: assetPath,
            profile: 'original',
        },
        params.runtimeConfig,
    )
}

function trackSupplementalSignupTask(params: {
    backgroundTaskTracker?: BackgroundFunctionTaskTracker
    promise: Promise<unknown>
    contextLabel: string
    payload?: Record<string, unknown>
}): void {
    params.backgroundTaskTracker?.track({
        functionName: 'initialize-user',
        contextLabel: params.contextLabel,
        promise: params.promise,
        payload: params.payload,
    })

    if (!params.backgroundTaskTracker) {
        void params.promise.catch((error) => {
            console.error('Failed to set up X profile data:', error)
        })
    }
}

/**
 * Creates the new user's Featurebase contact, subscribed to the changelog,
 * so the help chat and changelog emails know them before they open the chat.
 * A failure goes to Sentry and leaves `featurebaseSignedUp` false, which
 * marks the user for a later backfill.
 */
async function registerFeaturebaseContact(params: {
    services: BackendServicesModules
    storage: BackendStorageModules
    userId: string
    email: string
    name: string | null
    picture: string | null
}): Promise<void> {
    try {
        await params.services.featurebase.upsertContact({
            userId: params.userId,
            email: params.email,
            name: params.name,
            profilePicture: params.picture,
            subscribedToChangelog: true,
        })
        await params.storage.user.updateUser(params.userId, {
            featurebaseSignedUp: true,
        })
    } catch (error) {
        params.services.backendSentry.captureException(error, {
            context: 'featurebase-signup-contact',
            extras: { userId: params.userId },
        })
    }
}

async function runXProfileSetup(params: {
    userId: string
    xProfileSetup: InitializeUserInput['xProfileSetup']
    backgroundTaskTracker?: BackgroundFunctionTaskTracker
}): Promise<void> {
    const { xProfileSetup } = params
    const shouldUseXProvider =
        xProfileSetup?.providerId === 'twitter' ||
        xProfileSetup?.providerId === 'x'
    const providerToken = shouldUseXProvider
        ? xProfileSetup?.providerToken?.trim()
        : null
    const twitterHandle = xProfileSetup?.twitterHandle?.trim()
    const twitterUserId = xProfileSetup?.twitterUserId?.trim()
    if (
        !xProfileSetup ||
        (!providerToken &&
            !twitterHandle &&
            !twitterUserId &&
            !shouldUseXProvider)
    ) {
        return
    }

    const promise = xProfileSetup.apply({
        userId: params.userId,
        providerToken,
        twitterHandle,
        twitterUserId,
        assignMemexHandleIfMissing: true,
        assignDisplayNameIfMissing: true,
        requireProfileIdentifier: xProfileSetup.runInline === true,
        requireFetchedProfile:
            xProfileSetup.runInline === true &&
            (!!twitterHandle || !!twitterUserId),
    })

    if (xProfileSetup.runInline) {
        await promise
        return
    }

    if (shouldUseXProvider) {
        await promise.catch((error) => {
            console.error('Failed to set up X profile data:', error)
        })
        return
    }

    trackSupplementalSignupTask({
        backgroundTaskTracker: params.backgroundTaskTracker,
        contextLabel: 'x-profile-setup',
        promise,
        payload: {
            userId: params.userId,
        },
    })
}

const isEmailAlreadyRegisteredError = (error: unknown): boolean => {
    if (!error || typeof error !== 'object') {
        return false
    }
    const errorObj = error as {
        message?: unknown
        details?: unknown
        hint?: unknown
        code?: unknown
    }
    const message =
        `${errorObj.message ?? ''} ${errorObj.details ?? ''} ${errorObj.hint ?? ''}`.toLowerCase()
    const code = String(errorObj.code ?? '').toLowerCase()
    return (
        code === '23505' ||
        message.includes('already exists') ||
        message.includes('already been registered') ||
        message.includes('already taken') ||
        message.includes('duplicate') ||
        message.includes('unique') ||
        (message.includes('email address') && message.includes('already'))
    )
}

const hasEmailAlreadyRegisteredProfile = async (
    storage: BackendStorageModules,
    email: string,
    currentUserId?: string,
): Promise<boolean> => {
    try {
        const existingUser = await storage.user.getUserByEmail(email)
        return !!existingUser && existingUser.id !== currentUserId
    } catch {
        return false
    }
}

async function createDefaultTagPickerStructure(
    authStorage: BackendStorageModules['auth'],
    userId: string,
    now: number,
): Promise<void> {
    const nowIso = new Date(now).toISOString()
    const rootFolderId = generateUUID()
    const specialTagRows = SPECIAL_TAG_TYPES.map((specialType) => ({
        id: generateUUID(),
        user_id: userId,
        name: SPECIAL_TAG_TYPE_TO_NAME[specialType],
        special_type: specialType,
        created_at: nowIso,
        updated_at: nowIso,
    }))

    await authStorage.createDefaultTagPickerStructure({
        tags: specialTagRows,
        folders: [
            {
                id: rootFolderId,
                user_id: userId,
                name: ROOT_FOLDER_NAME,
                parent_id: null,
                members: specialTagRows.map((tag, index) => ({
                    id: tag.id,
                    type: 'tag',
                    position: DEFAULT_SPACE_BETWEEN * (index + 1),
                })),
                created_at: nowIso,
                updated_at: nowIso,
            },
        ],
    })
}

export async function initializeUser(
    input: InitializeUserInput,
): Promise<User> {
    const {
        storage,
        services,
        email,
        userId,
        now,
        name,
        picture,
        password,
        likelyTimeZone,
        likelyTimeZoneSource,
        signupIpAddress,
        signupIpAddressSource,
        isClaimablePlaceholder,
        xProfileSetup,
        backgroundTaskTracker,
    } = input
    let user: User

    const wrapError = (err: unknown, context: string): Error => {
        if (err instanceof Error) return err
        if (err && typeof err === 'object') {
            const e = err as Record<string, unknown>
            return new Error(
                `${context}: ${e.message || e.code || JSON.stringify(e)}`,
            )
        }
        return new Error(`${context}: ${String(err)}`)
    }

    try {
        if (userId) {
            const { user: existingAuthUser, error } =
                await services.authAdmin.getUserById(userId)
            if (error) throw wrapError(error, 'getUserById failed')
            if (!existingAuthUser) throw new Error('User not found')
            user = existingAuthUser
        } else {
            // The auth admin API doesn't have a direct "getUserByEmail" for admin in the same way,
            // but we can list users or just try to create/get
            const { users, error } = await services.authAdmin.listUsers()
            if (error) throw wrapError(error, 'listUsers failed')
            const foundUser = users.find((u) => u.email === email)
            if (!foundUser) throw new Error('auth/user-not-found')
            user = foundUser
        }

        const metadata = user.user_metadata ?? {}
        if (
            (name && metadata.full_name !== name) ||
            (picture && metadata.avatar_url !== picture)
        ) {
            const { user: updatedAuthUser, error } =
                await services.authAdmin.updateUserById(user.id, {
                    user_metadata: {
                        ...metadata,
                        full_name: name ?? metadata.full_name,
                        avatar_url: picture ?? metadata.avatar_url,
                    },
                })
            if (error) throw wrapError(error, 'updateUserById failed')
            if (!updatedAuthUser) throw new Error('Update failed')
            user = updatedAuthUser
        }
    } catch (error) {
        if (!userId && (error as Error).message === 'auth/user-not-found') {
            const { user: createdAuthUser, error: createError } =
                await services.authAdmin.createUser({
                    email,
                    emailConfirm: true,
                    userMetadata: {
                        full_name: name,
                        avatar_url: picture,
                    },
                    password,
                })
            if (createError) {
                console.error('Failed to create user', createError)
                if (isEmailAlreadyRegisteredError(createError)) {
                    throw new Error(
                        'This email address has already been registered.',
                    )
                }
                throw wrapError(createError, 'createUser failed')
            }
            if (!createdAuthUser) throw new Error('Creation failed')
            user = createdAuthUser
        } else {
            console.error('Failed to get or create user', error)
            throw error instanceof Error
                ? error
                : wrapError(error, 'Auth operation failed')
        }
    }

    const finalUserId = user.id
    const metadata = user.user_metadata ?? {}
    const finalName = normalizeDisplayName(
        name ?? metadata.full_name ?? metadata.name,
    )
    const remoteFinalPicture =
        picture ?? metadata.avatar_url ?? metadata.picture ?? null
    let finalPicture = remoteFinalPicture

    let existingUser
    try {
        existingUser = await storage.user.getUser(finalUserId)
    } catch (getUserError) {
        console.error('Failed to get user:', getUserError)
        throw getUserError
    }

    if (!existingUser) {
        try {
            finalPicture =
                (await storeRemoteSignupAvatar({
                    service: services.auth,
                    storage: storage.auth,
                    runtimeConfig: services.runtimeConfig,
                    userId: finalUserId,
                    picture: remoteFinalPicture,
                })) ?? remoteFinalPicture
        } catch (avatarError) {
            console.error(
                'Failed to store signup avatar; using provider avatar URL:',
                avatarError,
            )
        }

        const featurebaseJwtToken = isEmulator()
            ? null
            : generateOptionalFeaturebaseJWT(
                  finalUserId,
                  email,
                  finalName,
                  finalPicture,
              )

        const defaultEntitlements = getDefaultEntitlements(now)
        const onboardingPath = createInitialOnboardingPath({
            now: new Date(now).toISOString(),
            platform: 'desktop',
            userId: finalUserId,
        })

        try {
            await storage.user.createUser({
                id: finalUserId,
                email,
                name: finalName,
                picture: finalPicture,
                featurebaseJwtToken,
                entitlements: defaultEntitlements,
                onboardingPath,
                likelyTimeZone,
                likelyTimeZoneSource,
                signupIpAddress,
                signupIpAddressSource,
                isTwitterBotPlaceholder: isClaimablePlaceholder === true,
                now,
            })

            await createDefaultTagPickerStructure(
                storage.auth,
                finalUserId,
                now,
            )
        } catch (createUserError) {
            const hasRegisteredProfile = await hasEmailAlreadyRegisteredProfile(
                storage,
                email,
                finalUserId,
            )
            if (hasRegisteredProfile) {
                throw new Error(
                    'This email address has already been registered.',
                )
            }

            if (isEmailAlreadyRegisteredError(createUserError)) {
                const initializedUser = await storage.user
                    .getUser(finalUserId)
                    .catch(() => null)
                if (initializedUser) {
                    return user
                }
            }

            console.error(
                'Failed during new-user initialization storage setup:',
                createUserError,
            )
            throw createUserError
        }

        // Only a server that signs Featurebase tokens uses Featurebase:
        // not the emulator, not a self-hosted server.
        if (featurebaseJwtToken != null) {
            trackSupplementalSignupTask({
                backgroundTaskTracker,
                contextLabel: 'Register the new user with Featurebase',
                payload: { userId: finalUserId },
                promise: registerFeaturebaseContact({
                    services,
                    storage,
                    userId: finalUserId,
                    email,
                    name: finalName,
                    picture: finalPicture,
                }),
            })
        }

        // Airtable sync path intentionally disabled for now while the integration
        // is non-functional in local emulator flows.
        // if (isEmulator()) {
        //     await services.airtable
        //         .createOrUpdateUser({
        //             email,
        //             name: finalName,
        //             type: ['New User'],
        //             memexUserId: finalUserId,
        //         })
        //         .catch((error) => {
        //             console.error('Failed to update Airtable user:', error)
        //         })
        // }
    } else {
        const profileRow = await storage.auth
            .getUserInitializationProfile(finalUserId)
            .catch((error) => {
                throw wrapError(error, 'Failed to inspect user entitlements')
            })
        const hydratedProfile = await storage.user.getUser(finalUserId)

        const updates: Partial<UserDoc> = {}

        if (profileRow?.email !== email) {
            updates.email = email
        }

        if (!hasExistingEntitlements(profileRow?.entitlements)) {
            updates.entitlements = getDefaultEntitlements(now)
        }

        if (hydratedProfile?.onboardingPath == null) {
            updates.onboardingPath = createInitialOnboardingPath({
                now: new Date(now).toISOString(),
                platform: 'desktop',
                userId: finalUserId,
            })
        }

        const rawExistingName =
            typeof hydratedProfile?.name === 'string'
                ? hydratedProfile.name.trim()
                : ''
        if (rawExistingName !== finalName) {
            updates.name = finalName
        }

        if (profileRow?.picture !== finalPicture) {
            updates.picture = finalPicture
        }

        if (
            hydratedProfile?.isTwitterBotPlaceholder === true &&
            isClaimablePlaceholder !== true
        ) {
            updates.isTwitterBotPlaceholder = false
        }

        const existingFeaturebaseJwtToken =
            typeof profileRow?.featurebase_jwt_token === 'string'
                ? profileRow.featurebase_jwt_token.trim()
                : ''
        const featurebaseJwtToken = generateOptionalFeaturebaseJWT(
            finalUserId,
            email,
            finalName,
            finalPicture,
        )
        if (
            !existingFeaturebaseJwtToken &&
            !isEmulator() &&
            featurebaseJwtToken
        ) {
            updates.featurebaseJwtToken = featurebaseJwtToken
        }

        if (Object.keys(updates).length > 0) {
            try {
                await storage.user.updateUser(finalUserId, updates)
            } catch (updateUserError) {
                console.error(
                    'Failed during existing-user initialization update:',
                    updateUserError,
                )
                throw wrapError(
                    updateUserError,
                    'updateUser failed during initialization',
                )
            }
        }
    }

    const initializedProfile = await storage.user.getUser(finalUserId)
    if (!initializedProfile) {
        throw new Error('User profile is unavailable after initialization')
    }
    await input.grantV1Subscriber({
        userId: finalUserId,
        email,
        entitlements: initializedProfile.entitlements,
        now,
    })

    await runXProfileSetup({
        userId: finalUserId,
        xProfileSetup,
        backgroundTaskTracker,
    })

    return user
}

export function generateFeaturebaseJWT(
    userId: string,
    email: string,
    name: string | null,
    picture: string | null,
): string {
    const jwtSecret = requireEnv('FEATUREBASE_JWT_SECRET')

    return signFeaturebaseJWT(userId, email, name, picture, jwtSecret)
}

function generateOptionalFeaturebaseJWT(
    userId: string,
    email: string,
    name: string | null,
    picture: string | null,
): string | null {
    const jwtSecret = getEnv('FEATUREBASE_JWT_SECRET').trim()
    if (!jwtSecret) return null

    return signFeaturebaseJWT(userId, email, name, picture, jwtSecret)
}

function signFeaturebaseJWT(
    userId: string,
    email: string,
    name: string | null,
    picture: string | null,
    jwtSecret: string,
): string {
    const userData = {
        name: normalizeDisplayName(name) ?? '',
        email,
        userId,
        profilePicture: picture,
        subscribedToChangelog: true,
    }

    return jwt.sign(userData, jwtSecret, {
        algorithm: 'HS256',
    })
}

async function createUserRecords(
    storage: BackendStorageModules,
    userId: string,
    email: string,
    name: string,
    picture: string | null,
    now: number,
): Promise<void> {
    const featurebaseJwtToken = generateOptionalFeaturebaseJWT(
        userId,
        email,
        name,
        picture,
    )

    const userData: UserDoc = {
        id: userId,
        email,
        name,
        picture,
        featurebaseJwtToken: featurebaseJwtToken ?? '',
        created_at: now,
        updated_at: now,
    }

    await storage.user.createUser({
        id: userId,
        email,
        name,
        picture,
        featurebaseJwtToken,
        now,
    })
}

import type { User } from '@supabase/supabase-js'
import type { UserDoc } from '@app/common/features/users/types'
import type { UserInitializationWorkflow } from '../../../functions/types'
import type { TwitterBotBackendDeps, TwitterBotUserInput } from '../types'
import { isTwitterBotPlaceholderEmail } from '../utils/placeholder-email'

const PLACEHOLDER_EMAIL_DOMAIN = 'twitter-bot.memex.garden'
const AUTH_LIST_USERS_PAGE_SIZE = 200
const TEST_USER_EMAIL_LOCAL_PREFIX = 'test_'
const TEST_USER_METADATA_MARKER_KEY = 'memex_test_user'
const USER_PROFILE_RETRY_ATTEMPTS = 10
const USER_PROFILE_RETRY_DELAY_MS = 50

type TwitterBotUserDeps = Pick<
    TwitterBotBackendDeps,
    'storage' | 'services'
> & {
    functionsTestMode: boolean
    initializeUser: UserInitializationWorkflow['initializeUser']
}

function getPlaceholderEmail(
    twitterUserId: string,
    functionsTestMode: boolean,
): string {
    const localPart = `x-user-${twitterUserId}`
    const managedLocalPart = functionsTestMode
        ? `${TEST_USER_EMAIL_LOCAL_PREFIX}${localPart}`
        : localPart
    return `${managedLocalPart}@${PLACEHOLDER_EMAIL_DOMAIN}`
}

function isEmailAlreadyRegisteredError(error: unknown): boolean {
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
        code === 'email_exists' ||
        code === '23505' ||
        message.includes('already exists') ||
        message.includes('already been registered') ||
        message.includes('already taken') ||
        message.includes('duplicate') ||
        (message.includes('email address') && message.includes('already'))
    )
}

async function findAuthUserByEmail(
    deps: TwitterBotUserDeps,
    email: string,
): Promise<User | null> {
    let page = 1

    while (true) {
        const { users, error } = await deps.services.authAdmin.listUsers({
            page,
            perPage: AUTH_LIST_USERS_PAGE_SIZE,
        })
        if (error) {
            throw error
        }

        const matchedUser = users.find((user) => user.email === email) ?? null
        if (matchedUser) {
            return matchedUser
        }

        if (users.length < AUTH_LIST_USERS_PAGE_SIZE) {
            return null
        }

        page += 1
    }
}

async function waitForCreatedUserProfile(
    deps: TwitterBotUserDeps,
    userId: string,
): Promise<UserDoc | null> {
    for (let attempt = 0; attempt < USER_PROFILE_RETRY_ATTEMPTS; attempt += 1) {
        const createdUser =
            await deps.storage.user.getUserWithPublicProfile(userId)
        if (createdUser) {
            return createdUser
        }

        if (attempt < USER_PROFILE_RETRY_ATTEMPTS - 1) {
            await new Promise((resolve) =>
                setTimeout(resolve, USER_PROFILE_RETRY_DELAY_MS),
            )
        }
    }

    return null
}

async function ensurePlaceholderAuthUser(
    deps: TwitterBotUserDeps,
    params: {
        twitterUserId: string
        twitterHandle: string
        twitterName?: string | null
    },
): Promise<User> {
    const email = getPlaceholderEmail(
        params.twitterUserId,
        deps.functionsTestMode,
    )
    const displayName =
        params.twitterName?.trim() ||
        (params.twitterHandle.trim()
            ? `@${params.twitterHandle.trim()}`
            : `X user ${params.twitterUserId}`)

    const existingUser = await findAuthUserByEmail(deps, email)
    if (existingUser) {
        return existingUser
    }

    const { user, error } = await deps.services.authAdmin.createUser({
        email,
        emailConfirm: true,
        userMetadata: {
            full_name: displayName,
            ...(deps.functionsTestMode
                ? { [TEST_USER_METADATA_MARKER_KEY]: true }
                : {}),
        },
    })

    if (error) {
        if (isEmailAlreadyRegisteredError(error)) {
            const existingAfterConflict = await findAuthUserByEmail(deps, email)
            if (existingAfterConflict) {
                return existingAfterConflict
            }
        }
        throw error
    }
    if (!user) {
        throw new Error('Failed to create Twitter bot placeholder auth user')
    }

    return user
}

function getTwitterBotUserUpdate(params: {
    twitterUserId: string
    twitterHandle: string
    twitterName?: string | null
    twitterProfile?: UserDoc['twitterProfile']
    isTwitterBotPlaceholder: boolean
}): Partial<UserDoc> {
    const twitterProfile: NonNullable<UserDoc['twitterProfile']> = {
        handle: params.twitterHandle,
        displayName:
            params.twitterName?.trim() ||
            params.twitterProfile?.displayName ||
            null,
        userId: params.twitterUserId,
        bio: params.twitterProfile?.bio ?? null,
        profilePictureUrl: params.twitterProfile?.profilePictureUrl ?? null,
    }

    return {
        twitterUserId: params.twitterUserId,
        twitterHandle: params.twitterHandle,
        twitterProfile,
        isTwitterBotPlaceholder: params.isTwitterBotPlaceholder,
    }
}

async function getOrCreateTwitterBotUser(
    deps: TwitterBotUserDeps,
    params: TwitterBotUserInput,
): Promise<UserDoc> {
    const normalizedTwitterUserId = params.twitterUserId.trim()
    const normalizedTwitterHandle = params.twitterHandle.trim()

    if (!normalizedTwitterUserId) {
        throw new Error('Twitter user ID is required')
    }
    if (!normalizedTwitterHandle) {
        throw new Error('Twitter handle is required')
    }

    const existingUser = await resolveExistingTwitterBotUser(deps, {
        twitterUserId: normalizedTwitterUserId,
        twitterHandle: normalizedTwitterHandle,
    })
    if (existingUser) {
        return existingUser
    }

    const authUser = await ensurePlaceholderAuthUser(deps, {
        twitterUserId: normalizedTwitterUserId,
        twitterHandle: normalizedTwitterHandle,
        twitterName: params.twitterName,
    })

    await deps.initializeUser({
        storage: deps.storage,
        services: deps.services,
        email:
            authUser.email ??
            getPlaceholderEmail(
                normalizedTwitterUserId,
                deps.functionsTestMode,
            ),
        userId: authUser.id,
        now: Date.now(),
        name: params.twitterName?.trim() || `@${normalizedTwitterHandle}`,
    })

    await deps.storage.user.updateUser(
        authUser.id,
        getTwitterBotUserUpdate({
            twitterUserId: normalizedTwitterUserId,
            twitterHandle: normalizedTwitterHandle,
            twitterName: params.twitterName,
            isTwitterBotPlaceholder: true,
        }),
    )

    const createdUser = await waitForCreatedUserProfile(deps, authUser.id)
    if (!createdUser) {
        throw new Error(
            'Twitter bot user initialization did not create a user profile',
        )
    }

    return createdUser
}

async function resolveExistingTwitterBotUser(
    deps: TwitterBotUserDeps,
    params: {
        twitterUserId: string
        twitterHandle: string
    },
): Promise<UserDoc | null> {
    const normalizedTwitterUserId = params.twitterUserId.trim()
    const normalizedTwitterHandle = params.twitterHandle.trim()

    if (!normalizedTwitterUserId || !normalizedTwitterHandle) {
        return null
    }

    const existingUser = await deps.storage.user.getUserByTwitterUserId(
        normalizedTwitterUserId,
    )
    if (existingUser) {
        const inferredPlaceholderState =
            existingUser.isTwitterBotPlaceholder === true ||
            isTwitterBotPlaceholderEmail(existingUser.email)
        if (
            existingUser.twitterHandle !== normalizedTwitterHandle ||
            existingUser.isTwitterBotPlaceholder !== inferredPlaceholderState
        ) {
            await deps.storage.user.updateUser(
                existingUser.id,
                getTwitterBotUserUpdate({
                    twitterUserId: normalizedTwitterUserId,
                    twitterHandle: normalizedTwitterHandle,
                    twitterProfile: existingUser.twitterProfile,
                    isTwitterBotPlaceholder: inferredPlaceholderState,
                }),
            )
        }

        const refreshedUser = await deps.storage.user.getUserWithPublicProfile(
            existingUser.id,
        )
        if (!refreshedUser) {
            throw new Error('Twitter bot user exists but could not be reloaded')
        }
        return refreshedUser
    }

    // Only the immutable X user id links a mention to an account. A handle
    // can be recycled or stale, so an account that only matches by handle is
    // never adopted here; its owner claims the X identity from their own
    // signed-in account instead.
    return null
}

export class TwitterBotUserLogic {
    constructor(private readonly deps: TwitterBotUserDeps) {}

    getOrCreate(params: TwitterBotUserInput): Promise<UserDoc> {
        return getOrCreateTwitterBotUser(this.deps, params)
    }

    resolveExisting(
        params: Pick<TwitterBotUserInput, 'twitterUserId' | 'twitterHandle'>,
    ): Promise<UserDoc | null> {
        return resolveExistingTwitterBotUser(this.deps, params)
    }
}

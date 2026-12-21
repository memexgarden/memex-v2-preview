import type { CommonDatabaseClient } from '../../storage/database-client-types'
import { TEST_USER } from './constants'

export interface MemexTestOptions {
    skipDataWipe?: boolean
    setupTestUser?: boolean
    testUserEmail?: string
    testUserPassword?: string
}

type TestUserAdminClient = Pick<CommonDatabaseClient, 'auth' | 'from'>

type AuthUserSummary = {
    id: string
    email?: string | null
    user_metadata?: Record<string, unknown> | null
}

const TEST_USER_METADATA_MARKER_KEY = 'memex_test_user'
const AUTH_USERS_PAGE_SIZE = 1000
const ID_BATCH_SIZE = 100
const LOCAL_TEST_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])
const SHARED_ROOT_CONTENT_TYPES = [
    'twitter',
    'twitterProfile',
    'linkedin',
    'linkedinProfile',
    'instagram',
    'instagramProfile',
    'tiktok',
    'reddit',
    'subreddit',
    'facebook',
    'youtube',
    'youtubeChannel',
] as const

function splitIntoBatches<T>(values: T[], size: number): T[][] {
    if (values.length === 0) {
        return []
    }
    const chunks: T[][] = []
    for (let index = 0; index < values.length; index += size) {
        chunks.push(values.slice(index, index + size))
    }
    return chunks
}

function isMissingTableError(error: {
    code?: string | null
    message?: string | null
}): boolean {
    const message = String(error.message ?? '').toLowerCase()
    return (
        error.code === 'PGRST116' ||
        message.includes("could not find the table 'public.")
    )
}

export function isLocalTestApiUrl(url: string): boolean {
    if (!url.trim()) {
        return false
    }

    try {
        const parsedUrl = new URL(url)
        return LOCAL_TEST_HOSTS.has(parsedUrl.hostname.toLowerCase())
    } catch {
        return false
    }
}

export function assertLocalTestTarget(url: string): void {
    if (isLocalTestApiUrl(url)) {
        return
    }

    throw new Error(
        `Refusing to run test setup against non-local API URL "${url}". Start the local stack with "npm run db:start" and try again.`,
    )
}

function hasTestUserMetadataMarker(
    metadata: Record<string, unknown> | null | undefined,
): boolean {
    return metadata?.[TEST_USER_METADATA_MARKER_KEY] === true
}

function isManagedTestAuthUser(user: AuthUserSummary): boolean {
    return hasTestUserMetadataMarker(user.user_metadata)
}

function buildTestUserMetadata(
    metadata: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
    return {
        ...(metadata ?? {}),
        [TEST_USER_METADATA_MARKER_KEY]: true,
    }
}

async function listManagedTestAuthUsers(
    adminClient: TestUserAdminClient,
): Promise<{
    users: AuthUserSummary[]
    error: {
        code?: string | null
        message?: string | null
    } | null
}> {
    const users: AuthUserSummary[] = []
    let page = 1

    while (true) {
        const { data, error } = await adminClient.auth.admin.listUsers({
            page,
            perPage: AUTH_USERS_PAGE_SIZE,
        })
        if (error) {
            return { users: [], error }
        }

        const pageUsers = data?.users ?? []
        for (const user of pageUsers) {
            const userMetadata =
                user.user_metadata &&
                typeof user.user_metadata === 'object' &&
                !Array.isArray(user.user_metadata)
                    ? (user.user_metadata as Record<string, unknown>)
                    : null

            if (
                !isManagedTestAuthUser({ ...user, user_metadata: userMetadata })
            ) {
                continue
            }
            users.push({
                id: user.id,
                email: user.email,
                user_metadata: userMetadata,
            })
        }

        if (pageUsers.length < AUTH_USERS_PAGE_SIZE) {
            break
        }
        page += 1
    }

    return { users, error: null }
}

async function findTestAuthUserByEmail(
    adminClient: TestUserAdminClient,
    email: string,
) {
    for (let page = 1; ; page += 1) {
        const { data, error } = await adminClient.auth.admin.listUsers({
            page,
            perPage: AUTH_USERS_PAGE_SIZE,
        })
        if (error) {
            return { user: null, error }
        }

        const users = data.users
        const user = users.find((candidate) => candidate.email === email)
        if (user || users.length < AUTH_USERS_PAGE_SIZE) {
            return { user: user ?? null, error: null }
        }
    }
}

async function collectCandidateTestOwnedRows(
    db: CommonDatabaseClient,
    userIds: string[],
): Promise<{
    libraryIds: string[]
    candidateSharedContentIds: string[]
}> {
    const libraryIds = new Set<string>()
    const candidateSharedContentIds = new Set<string>()

    for (const userIdBatch of splitIntoBatches(userIds, ID_BATCH_SIZE)) {
        const { data, error } = await db
            .from('user_content_entities')
            .select('id, content_id')
            .in('user_id', userIdBatch)

        if (error) {
            console.error(
                'Error loading test-owned user_content_entities rows:',
                error,
            )
            continue
        }

        for (const row of data ?? []) {
            if (row.id) {
                libraryIds.add(row.id)
            }
            if (row.content_id) {
                candidateSharedContentIds.add(row.content_id)
            }
        }
    }

    return {
        libraryIds: [...libraryIds],
        candidateSharedContentIds: [...candidateSharedContentIds],
    }
}

async function pruneUnreferencedSharedContentEntities(params: {
    db: CommonDatabaseClient
    candidateSharedContentIds: string[]
}): Promise<void> {
    const { db, candidateSharedContentIds } = params
    const allSharedContentIds = new Set(candidateSharedContentIds)

    // Managed test-user rows are not the only source of stale shared content.
    // Some tests create canonical shared roots directly, so cleanup also needs
    // to scan the shared root table for orphaned rows with no library refs.
    const { data: sharedContentRows, error: sharedContentError } = await db
        .from('content_entities')
        .select('id')
        .is('user_id', null)
        .in('type', [...SHARED_ROOT_CONTENT_TYPES])

    if (sharedContentError && !isMissingTableError(sharedContentError)) {
        console.error(
            'Error loading shared content entities for orphan pruning:',
            sharedContentError,
        )
    }

    for (const row of sharedContentRows ?? []) {
        if (row.id) {
            allSharedContentIds.add(row.id)
        }
    }

    if (allSharedContentIds.size === 0) {
        return
    }

    const referencedContentIds = new Set<string>()

    for (const contentIdBatch of splitIntoBatches(
        [...allSharedContentIds],
        ID_BATCH_SIZE,
    )) {
        for (let offset = 0; ; offset += ID_BATCH_SIZE) {
            const { data, error } = await db
                .from('user_content_entities')
                .select('content_id')
                .in('content_id', contentIdBatch)
                .order('id')
                .range(offset, offset + ID_BATCH_SIZE - 1)

            if (error) {
                throw new Error('Failed to check remaining library links', {
                    cause: error,
                })
            }

            for (const row of data) {
                if (row.content_id) {
                    referencedContentIds.add(row.content_id)
                }
            }
            if (data.length < ID_BATCH_SIZE) {
                break
            }
        }
    }

    const unreferencedSharedContentIds = [...allSharedContentIds].filter(
        (id) => !referencedContentIds.has(id),
    )

    for (const contentIdBatch of splitIntoBatches(
        unreferencedSharedContentIds,
        ID_BATCH_SIZE,
    )) {
        const { error } = await db
            .from('content_entities')
            .delete()
            .is('user_id', null)
            .in('id', contentIdBatch)

        if (error && !isMissingTableError(error)) {
            console.error(
                'Error pruning unreferenced shared content entities:',
                error,
            )
        }
    }
}

async function ensureTestUserMetadataMarker(params: {
    adminClient?: TestUserAdminClient
    user: AuthUserSummary
}): Promise<void> {
    const { adminClient, user } = params
    if (!adminClient || hasTestUserMetadataMarker(user.user_metadata)) {
        return
    }

    const { error } = await adminClient.auth.admin.updateUserById(user.id, {
        user_metadata: buildTestUserMetadata(user.user_metadata),
    })
    if (error) {
        throw error
    }
}

function isAuthUserAlreadyExistsError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }
    const message = String(
        (error as { message?: unknown }).message ?? '',
    ).toLowerCase()
    return (
        message.includes('already registered') ||
        message.includes('already been registered') ||
        message.includes('already exists') ||
        message.includes('exists')
    )
}

function isRetryableAuthAdminError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }
    const errorRecord = error as { name?: unknown; status?: unknown }
    const name = String(errorRecord.name ?? '')
    const status = Number(errorRecord.status)
    return name === 'AuthRetryableFetchError' || status === 429
}

function isAuthCreateDatabaseError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }
    const message = String(
        (error as { message?: unknown }).message ?? '',
    ).toLowerCase()
    return message.includes('database error creating new user')
}

function isUserProfileProvisioningDelayError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    return String((error as { message?: unknown }).message ?? '').includes(
        'user_profiles_id_fkey',
    )
}

function isAuthUserNotFoundError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    return String((error as { message?: unknown }).message ?? '')
        .toLowerCase()
        .includes('user not found')
}

async function ensureTestUserProfile(
    db: Pick<CommonDatabaseClient, 'from'>,
    user: {
        id: string
        email?: string | null
        user_metadata?: Record<string, unknown> | null
    },
): Promise<void> {
    const maxAttempts = 50

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const now = Date.now()
        const nowIso = new Date(now).toISOString()
        const { data: existingProfile, error: loadError } = await db
            .from('user_profiles')
            .select('email, picture, settings, onboarding_path, created_at')
            .eq('id', user.id)
            .maybeSingle()

        if (loadError && !isUserProfileProvisioningDelayError(loadError)) {
            throw loadError
        }

        const profile = {
            id: user.id,
            email:
                user.email ??
                existingProfile?.email ??
                `test_${user.id}@example.com`,
            picture:
                typeof user.user_metadata?.avatar_url === 'string'
                    ? user.user_metadata.avatar_url
                    : (existingProfile?.picture ?? null),
            settings: existingProfile?.settings ?? {},
            onboarding_path: existingProfile?.onboarding_path ?? {},
            created_at: existingProfile?.created_at ?? nowIso,
            updated_at: nowIso,
        }
        const { error } = existingProfile
            ? await db.from('user_profiles').update(profile).eq('id', user.id)
            : await db.from('user_profiles').insert(profile)

        if (!error) {
            const { error: publicProfileError } = await db
                .from('user_public_profiles')
                .upsert(
                    {
                        user_id: user.id,
                        display_name:
                            typeof user.user_metadata?.name === 'string'
                                ? user.user_metadata.name
                                : null,
                        metadata: {},
                        created_at: existingProfile?.created_at ?? nowIso,
                        updated_at: nowIso,
                    },
                    { onConflict: 'user_id' },
                )
            if (publicProfileError) {
                throw publicProfileError
            }
            return
        }

        if (
            (!isUserProfileProvisioningDelayError(error) &&
                error.code !== '23505') ||
            attempt === maxAttempts - 1
        ) {
            throw error
        }

        await new Promise((resolve) => setTimeout(resolve, 200))
    }
}

export async function clearTestDatabaseData(db: CommonDatabaseClient) {
    const { users: managedTestUsers, error: listUsersError } =
        await listManagedTestAuthUsers(db)
    if (listUsersError) {
        console.error(
            'Error listing auth users for managed test cleanup:',
            listUsersError,
        )
    }

    const managedTestUserIds = managedTestUsers.map((user) => user.id)

    const { libraryIds: managedTestLibraryIds, candidateSharedContentIds } =
        await collectCandidateTestOwnedRows(db, managedTestUserIds)

    for (const userIdBatch of splitIntoBatches(
        managedTestUserIds,
        ID_BATCH_SIZE,
    )) {
        const { error } = await db
            .from('twitter_bot_mentions')
            .delete()
            .in('user_id', userIdBatch)
        if (error && !isMissingTableError(error)) {
            console.error(
                'Error deleting twitter_bot_mentions by test user id:',
                error,
            )
        }
    }

    for (const libraryIdBatch of splitIntoBatches(
        managedTestLibraryIds,
        ID_BATCH_SIZE,
    )) {
        const { error: targetDeleteError } = await db
            .from('twitter_bot_mentions')
            .delete()
            .in('target_user_library_id', libraryIdBatch)
        if (targetDeleteError && !isMissingTableError(targetDeleteError)) {
            console.error(
                'Error deleting twitter_bot_mentions by target_user_library_id:',
                targetDeleteError,
            )
        }

        const { error: replyDeleteError } = await db
            .from('twitter_bot_mentions')
            .delete()
            .in('reply_user_library_id', libraryIdBatch)
        if (replyDeleteError && !isMissingTableError(replyDeleteError)) {
            console.error(
                'Error deleting twitter_bot_mentions by reply_user_library_id:',
                replyDeleteError,
            )
        }
    }

    for (const userIdBatch of splitIntoBatches(
        managedTestUserIds,
        ID_BATCH_SIZE,
    )) {
        const { data: views, error: viewsError } = await db
            .from('views')
            .select('id, user_id')
            .in('user_id', userIdBatch)
        if (viewsError) throw viewsError
        for (const view of views ?? []) {
            const { error } = await db.rpc('delete_view_with_ai', {
                p_user_id: view.user_id,
                p_view_id: view.id,
            })
            if (error) throw error
        }
    }

    for (const user of managedTestUsers) {
        const { error } = await db.auth.admin.deleteUser(user.id)
        if (error && !isAuthUserNotFoundError(error)) {
            console.error(
                `Error deleting managed test auth user ${user.id}:`,
                error,
            )
        }
    }

    await pruneUnreferencedSharedContentEntities({
        db,
        candidateSharedContentIds,
    })
}

export async function setupDatabaseTestUser(
    db: CommonDatabaseClient,
    email?: string,
    password?: string,
    options?: {
        adminClient?: TestUserAdminClient
        preferAdminOnly?: boolean
    },
) {
    const testEmail = email || TEST_USER.email
    const testPassword = password || TEST_USER.password
    const adminClient = options?.adminClient
    const preferAdminOnly = options?.preferAdminOnly === true

    if (adminClient && preferAdminOnly) {
        const maxAttempts = 4
        let lastError: unknown = null
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            const { data: createdUserData, error: createUserError } =
                await adminClient.auth.admin.createUser({
                    email: testEmail,
                    password: testPassword,
                    email_confirm: true,
                    user_metadata: buildTestUserMetadata(null),
                })

            if (!createUserError && createdUserData.user) {
                await ensureTestUserMetadataMarker({
                    adminClient,
                    user: createdUserData.user,
                })
                await ensureTestUserProfile(adminClient, createdUserData.user)
                return createdUserData.user
            }

            if (createUserError) {
                const { user: existingUser } = await findTestAuthUserByEmail(
                    adminClient,
                    testEmail,
                )
                if (existingUser) {
                    await ensureTestUserMetadataMarker({
                        adminClient,
                        user: existingUser,
                    })
                    await ensureTestUserProfile(adminClient, existingUser)
                    return existingUser
                }

                const { data: signInData, error: signInError } =
                    await db.auth.signInWithPassword({
                        email: testEmail,
                        password: testPassword,
                    })
                if (!signInError && signInData.user) {
                    await ensureTestUserMetadataMarker({
                        adminClient,
                        user: signInData.user,
                    })
                    await ensureTestUserProfile(adminClient, signInData.user)
                    return signInData.user
                }
            }

            if (
                createUserError &&
                isAuthUserAlreadyExistsError(createUserError)
            ) {
                lastError = createUserError
                if (attempt === maxAttempts) {
                    throw createUserError
                }

                await new Promise<void>((resolve) => {
                    setTimeout(resolve, 80 * attempt)
                })
                continue
            }

            lastError =
                createUserError ?? new Error('Failed to create test user')
            const isRecoverableAdminCreateError =
                createUserError != null &&
                (isRetryableAuthAdminError(createUserError) ||
                    isAuthCreateDatabaseError(createUserError))

            if (
                (!isRetryableAuthAdminError(lastError) &&
                    !isRecoverableAdminCreateError) ||
                attempt === maxAttempts
            ) {
                throw lastError
            }

            await new Promise<void>((resolve) => {
                setTimeout(resolve, 80 * attempt)
            })
        }

        throw lastError ?? new Error('Failed to create test user')
    }

    if (adminClient) {
        const { user: existingUser, error: listUsersError } =
            await findTestAuthUserByEmail(adminClient, testEmail)

        if (!listUsersError) {
            if (!existingUser) {
                const maxCreateAttempts = 4
                let createdUser: AuthUserSummary | null = null
                let lastCreateError: unknown = null

                for (
                    let attempt = 1;
                    attempt <= maxCreateAttempts;
                    attempt += 1
                ) {
                    const { data: createdUserData, error: createUserError } =
                        await adminClient.auth.admin.createUser({
                            email: testEmail,
                            password: testPassword,
                            email_confirm: true,
                            user_metadata: buildTestUserMetadata(null),
                        })

                    if (!createUserError && createdUserData.user) {
                        createdUser = createdUserData.user
                        break
                    }

                    if (isAuthUserAlreadyExistsError(createUserError)) {
                        const { user: refreshedExistingUser } =
                            await findTestAuthUserByEmail(
                                adminClient,
                                testEmail,
                            )
                        if (refreshedExistingUser) {
                            createdUser = refreshedExistingUser
                            break
                        }
                    }

                    lastCreateError =
                        createUserError ??
                        new Error('Failed to create test user')
                    if (
                        (!isRetryableAuthAdminError(lastCreateError) &&
                            !isAuthCreateDatabaseError(lastCreateError)) ||
                        attempt === maxCreateAttempts
                    ) {
                        throw lastCreateError
                    }

                    await new Promise<void>((resolve) => {
                        setTimeout(resolve, 80 * attempt)
                    })
                }

                if (!createdUser) {
                    throw (
                        lastCreateError ??
                        new Error('Failed to create test user')
                    )
                }

                await ensureTestUserMetadataMarker({
                    adminClient,
                    user: createdUser,
                })
            }

            if (existingUser) {
                await ensureTestUserMetadataMarker({
                    adminClient,
                    user: existingUser,
                })
            }
        }
    }

    const { data: signInData, error: signInError } =
        await db.auth.signInWithPassword({
            email: testEmail,
            password: testPassword,
        })
    if (!signInError && signInData.user) {
        await ensureTestUserMetadataMarker({
            adminClient,
            user: signInData.user,
        })
        await ensureTestUserProfile(adminClient ?? db, signInData.user)
        return signInData.user
    }

    const { data, error } = await db.auth.signUp({
        email: testEmail,
        password: testPassword,
        options: {
            data: {
                [TEST_USER_METADATA_MARKER_KEY]: true,
            },
        },
    })

    const message = error?.message?.toLowerCase() ?? ''
    const alreadyExists =
        message.includes('already registered') ||
        message.includes('already exists') ||
        message.includes('exists')

    // If user already exists, sign in
    if (error && alreadyExists) {
        const { data: signInData, error: signInError } =
            await db.auth.signInWithPassword({
                email: testEmail,
                password: testPassword,
            })
        if (signInError) {
            throw signInError
        }
        await ensureTestUserMetadataMarker({
            adminClient,
            user: signInData.user,
        })
        await ensureTestUserProfile(adminClient ?? db, signInData.user)
        return signInData.user
    }

    // Fallback for service-role test clients where user signup/signin is unavailable.
    if (error && !alreadyExists) {
        if (!adminClient) {
            throw error
        }

        const { user: existingUser } = await findTestAuthUserByEmail(
            adminClient,
            testEmail,
        )
        if (existingUser) {
            await ensureTestUserProfile(adminClient, existingUser)
            return existingUser
        }

        const { data: createdUserData, error: createUserError } =
            await adminClient.auth.admin.createUser({
                email: testEmail,
                password: testPassword,
                email_confirm: true,
                user_metadata: buildTestUserMetadata(null),
            })
        if (createUserError) {
            throw createUserError
        }
        if (!createdUserData.user) {
            throw new Error('Failed to create test user')
        }
        await ensureTestUserMetadataMarker({
            adminClient,
            user: createdUserData.user,
        })
        await ensureTestUserProfile(adminClient, createdUserData.user)
        return createdUserData.user
    }

    if (!data.user) {
        throw new Error('Failed to set up test user')
    }
    await ensureTestUserMetadataMarker({
        adminClient,
        user: data.user,
    })
    await ensureTestUserProfile(adminClient ?? db, data.user)
    return data.user
}

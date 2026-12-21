import type {
    PageUserProfile,
    UserDoc,
    UserProfileSocialLinks,
    UserSettings,
    UserTwitterProfileMetadata,
} from '@app/common/features/users/types'
import { DEFAULT_AI_CHAT_SELECTED_MODEL_IDS } from '@app/common/features/ai-chat/types'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import {
    hydrateUserSettingsFromStorage,
    preserveSensitiveUserSettings,
    sanitizeOpenRouterApiKeyForClientSettings,
    sanitizeUserSettingsForProfileCache,
    serializeUserSettingsForStorage,
} from '@app/common/features/users/settings-storage'
import type {
    BillingPlanId,
    ConsumeUserUsageBalanceResult,
    PatchUserEntitlementsInput,
    UsageEntitlement,
} from '@app/common/features/entitlements/types'
import { resolveStoredBillingPlanId } from '@app/common/features/entitlements/types'
import { normalizeUsageMicros } from '@app/common/features/usage-pricing/types'
import type { OnboardingPathDoc } from '@app/common/features/onboarding/types'
import type {
    ClientStorageModuleDeps,
    CommonStorageModuleDeps,
    CreateResult,
} from '@app/common/storage/types'
import type { TablesInsert } from '@app/common/storage/database.types'
import {
    getNowIso,
    mapTimestamps,
    requireUserId,
} from '@app/common/storage/database-helpers'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import {
    getTwitterHandleFromPublicProfileMetadata,
    getTwitterUserIdFromPublicProfileMetadata,
    mapUserPublicProfileSocialLinks,
    normalizeNullableString,
    normalizeUserTwitterProfileMetadata,
    serializeUserPublicProfileMetadata,
} from './public-profile-metadata'
import { loadCurrentUserBootBundle } from './current-user-boot'
import {
    isMissingOnboardingPathColumnError,
    isMissingFeaturebaseSignedUpColumnError,
    isMissingBetaChannelColumnError,
    isMissingSignupLocationMetadataColumnError,
    isMissingMemexHandleAvailabilityRpcError,
    isUserProfileProvisioningDelayError,
    isRetryableEntitlementRpcError,
} from './users-storage-errors'

const PRESERVED_SETTINGS_KEYS = [
    'legacyFirebaseUid',
    'firestoreMigrationV1',
    'firestoreMigrationV1Execution',
] as const
const ENTITLEMENT_RPC_MAX_ATTEMPTS = 4
const ENTITLEMENT_RPC_RETRY_BACKOFF_MS = 40

function preserveSystemSettings(params: {
    currentSettings?: Record<string, unknown> | null
    nextSettings: Record<string, unknown>
}): Record<string, unknown> {
    const mergedSettings = {
        ...params.nextSettings,
    } as Record<string, unknown>

    for (const key of PRESERVED_SETTINGS_KEYS) {
        const currentValue = params.currentSettings?.[key]
        if (mergedSettings[key] === undefined && currentValue !== undefined) {
            mergedSettings[key] = currentValue
        }
    }

    return mergedSettings
}

export function mapPublicProfileRowToPublicUserProfile(
    row: UserPublicProfileRow,
): PublicUserProfile {
    const socialLinks = mapUserPublicProfileSocialLinks(row.metadata)
    return {
        userId: row.user_id,
        name: row.display_name,
        bio: row.bio,
        socials: {
            memex: row.memex_handle,
            x_com: getTwitterHandleFromPublicProfileMetadata(row.metadata),
            website: socialLinks.website,
            facebook: socialLinks.facebook,
            reddit: socialLinks.reddit,
            tiktok: socialLinks.tiktok,
            instagram: socialLinks.instagram,
            substack: socialLinks.substack,
            youtube: socialLinks.youtube,
            other: socialLinks.other,
        },
    }
}

type EntitlementResolution =
    | {
          status: 'ok'
          entitlement: UsageEntitlement
      }
    | {
          status: 'missing_profile' | 'missing_entitlements'
          entitlement: null
      }

type ConsumeUsageBalanceRpcRow = {
    success: boolean | null
    reason: string | null
    usage_balance_payg_micros: number | null
    usage_balance_subscription_micros: number | null
}

type PatchEntitlementsRpcRow = {
    created_at_ms: number | null
    updated_at_ms: number | null
    status: string | null
    lemonsqueezy_id: string | null
    current_plan_id: string | null
    usage_balance_payg_micros: number | null
    usage_balance_subscription_micros: number | null
}

type XHandleLookupRpcRow = {
    user_id: string | null
}

export type PageUserProfileRpcRow = {
    user_id: string | null
    updated_at: string | null
    entitlements: unknown
    settings: unknown
    featurebase_jwt_token: string | null
    featurebase_signed_up: boolean | null
    beta_channel: boolean | null
    is_admin: boolean | null
    likely_time_zone: string | null
    likely_time_zone_source: string | null
    signup_ip_address: string | null
    signup_ip_address_source: string | null
    onboarding_path: unknown
}

type UserProfileVersionRpcRow = {
    user_id: string | null
    updated_at: string | null
    beta_channel: boolean | null
}

type UserMemexHandleRpcRow = {
    user_id: string | null
    memex_handle: string | null
}

export type UserPublicProfileRow = {
    user_id: string
    display_name: string | null
    bio: string | null
    memex_handle: string | null
    metadata: unknown
    created_at?: string
    updated_at?: string
}

export function mapEntitlements(
    rawEntitlements: unknown,
): UsageEntitlement | undefined {
    if (
        !rawEntitlements ||
        typeof rawEntitlements !== 'object' ||
        Array.isArray(rawEntitlements) ||
        Object.keys(rawEntitlements).length === 0
    ) {
        return undefined
    }

    const record = rawEntitlements as Record<string, unknown>
    const currentPlanId = resolveStoredBillingPlanId(record.currentPlanId)
    const usageBalancePaygMicros = normalizeUsageMicros(
        Number(record.usageBalancePaygMicros),
    )
    const usageBalanceSubscriptionMicros = normalizeUsageMicros(
        Number(record.usageBalanceSubscriptionMicros),
    )
    const selfHostPreorderedAt = Number(record.selfHostPreorderedAt)

    return {
        status:
            record.status === 'cancelled'
                ? 'cancelled'
                : record.status === 'pristine'
                  ? 'pristine'
                  : 'active',
        usageBalancePaygMicros,
        usageBalanceSubscriptionMicros,
        ...(Number.isFinite(selfHostPreorderedAt) && selfHostPreorderedAt > 0
            ? { selfHostPreorderedAt }
            : {}),
        createdAt: Number(record.createdAt ?? Date.now()),
        updatedAt: Number(record.updatedAt ?? Date.now()),
        lemonsqueezyId:
            typeof record.lemonsqueezyId === 'string'
                ? record.lemonsqueezyId
                : undefined,
        currentPlanId,
    }
}

export function mapPageUserProfile(
    row: PageUserProfileRpcRow | null | undefined,
): PageUserProfile | null {
    if (!row || typeof row.user_id !== 'string') {
        return null
    }
    const updatedAt =
        typeof row.updated_at === 'string'
            ? Date.parse(row.updated_at)
            : Number.NaN

    return {
        userId: row.user_id,
        updated_at: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
        entitlements: mapEntitlements(row.entitlements) ?? null,
        featurebaseJwtToken: row.featurebase_jwt_token,
        featurebaseSignedUp: row.featurebase_signed_up === true,
        betaChannel: row.beta_channel === true,
        isAdmin: row.is_admin === true,
        likelyTimeZone: row.likely_time_zone,
        likelyTimeZoneSource: row.likely_time_zone_source,
        signupIpAddress: row.signup_ip_address,
        signupIpAddressSource: row.signup_ip_address_source,
        onboardingPath:
            row.onboarding_path &&
            typeof row.onboarding_path === 'object' &&
            !Array.isArray(row.onboarding_path)
                ? (row.onboarding_path as OnboardingPathDoc)
                : undefined,
        settings:
            row.settings == null
                ? undefined
                : sanitizeUserSettingsForProfileCache(
                      row.settings as
                          | Record<string, unknown>
                          | null
                          | undefined,
                  ),
    }
}

function getStorageRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function preserveHiddenOpenRouterApiKey(params: {
    currentSettings: Record<string, unknown> | null
    nextSettings: Record<string, unknown>
}): Record<string, unknown> {
    const currentAIChat = getStorageRecord(params.currentSettings?.aiChat)
    const currentAIChatConfig =
        getStorageRecord(currentAIChat?.config) ?? currentAIChat
    const nextAIChatConfig = getStorageRecord(params.nextSettings.aiChat)
    const currentKey = currentAIChatConfig?.openRouterApiKey
    if (
        typeof currentKey !== 'string' ||
        currentKey.length === 0 ||
        !nextAIChatConfig
    ) {
        return params.nextSettings
    }

    const nextKeyStatus = getStorageRecord(
        nextAIChatConfig.openRouterApiKeyStatus,
    )
    if (nextAIChatConfig.openRouterApiKey !== '' || !nextKeyStatus) {
        return params.nextSettings
    }

    return {
        ...params.nextSettings,
        aiChat: {
            ...nextAIChatConfig,
            openRouterApiKey: currentKey,
        },
    }
}

export class UsersStorage {
    private readonly userByIdCache = new Map<string, Promise<UserDoc | null>>()

    constructor(private readonly deps: CommonStorageModuleDeps) {}

    getCurrentUserBootBundle() {
        return loadCurrentUserBootBundle({
            storage: this.deps.storage,
            mapProfile: mapPageUserProfile,
            mapPublicProfile: mapPublicProfileRowToPublicUserProfile,
        })
    }

    clearUserCache(userId?: string): void {
        if (userId) {
            this.userByIdCache.delete(userId)
            return
        }

        this.userByIdCache.clear()
    }

    private mapRowsToUserDoc(
        row: Record<string, unknown>,
        publicProfile?: UserPublicProfileRow | null,
    ): UserDoc {
        const entitlements = mapEntitlements(row.entitlements)
        return {
            id: row.id as string,
            email: row.email as string,
            name: publicProfile?.display_name ?? null,
            bio:
                typeof publicProfile?.bio === 'string'
                    ? publicProfile.bio
                    : publicProfile?.bio === null
                      ? null
                      : undefined,
            memexHandle:
                typeof publicProfile?.memex_handle === 'string'
                    ? publicProfile.memex_handle
                    : null,
            socialLinks: mapUserPublicProfileSocialLinks(
                publicProfile?.metadata,
            ),
            picture: row.picture as string | null,
            featurebaseJwtToken:
                typeof row.featurebase_jwt_token === 'string'
                    ? row.featurebase_jwt_token
                    : '',
            featurebaseSignedUp: row.featurebase_signed_up === true,
            betaChannel: row.beta_channel === true,
            isAdmin: row.is_admin === true,
            twitterUserId:
                getTwitterUserIdFromPublicProfileMetadata(
                    publicProfile?.metadata,
                ) ??
                (typeof row.twitter_user_id === 'string'
                    ? row.twitter_user_id
                    : null),
            twitterHandle: getTwitterHandleFromPublicProfileMetadata(
                publicProfile?.metadata,
            ),
            twitterProfile: normalizeUserTwitterProfileMetadata(
                publicProfile?.metadata,
            ),
            isTwitterBotPlaceholder: row.is_twitter_bot_placeholder === true,
            likelyTimeZone:
                typeof row.likely_time_zone === 'string'
                    ? row.likely_time_zone
                    : null,
            likelyTimeZoneSource:
                typeof row.likely_time_zone_source === 'string'
                    ? row.likely_time_zone_source
                    : null,
            signupIpAddress:
                typeof row.signup_ip_address === 'string'
                    ? row.signup_ip_address
                    : null,
            signupIpAddressSource:
                typeof row.signup_ip_address_source === 'string'
                    ? row.signup_ip_address_source
                    : null,
            settings:
                row.settings == null
                    ? undefined
                    : sanitizeUserSettingsForProfileCache(
                          row.settings as
                              | Record<string, unknown>
                              | null
                              | undefined,
                      ),
            entitlements,
            onboardingPath:
                row.onboarding_path &&
                typeof row.onboarding_path === 'object' &&
                !Array.isArray(row.onboarding_path)
                    ? (row.onboarding_path as OnboardingPathDoc)
                    : undefined,
            ...mapTimestamps(
                row as { created_at?: string; updated_at?: string },
            ),
        }
    }

    private canUseRpc(): boolean {
        return (
            typeof (this.deps.storage as { rpc?: unknown }).rpc === 'function'
        )
    }

    private getRpcClient<Data>(): typeof this.deps.storage & {
        rpc: (
            fn: string,
            args: Record<string, unknown>,
        ) => Promise<{
            data: Data | null
            error: unknown
        }>
    } {
        return this.deps.storage as typeof this.deps.storage & {
            rpc: (
                fn: string,
                args: Record<string, unknown>,
            ) => Promise<{
                data: Data | null
                error: unknown
            }>
        }
    }

    async getPageUserProfile(userId: string): Promise<PageUserProfile | null> {
        requireUserId(userId)
        if (!this.canUseRpc()) {
            const user = await this.getUser(userId)
            return user
                ? {
                      userId: user.id,
                      updated_at: user.updated_at,
                      entitlements: user.entitlements ?? null,
                      settings: user.settings,
                      featurebaseJwtToken: user.featurebaseJwtToken,
                      featurebaseSignedUp: user.featurebaseSignedUp,
                      betaChannel: user.betaChannel,
                      isAdmin: user.isAdmin,
                      onboardingPath: user.onboardingPath,
                  }
                : null
        }

        const { data, error } = await this.getRpcClient<
            PageUserProfileRpcRow[]
        >().rpc('memex_get_page_user_profile', {
            p_default_openrouter_model_ids: DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
        })

        if (error) {
            throw error
        }

        return mapPageUserProfile(data?.[0])
    }

    async getCurrentUserProfileVersion(userId: string): Promise<{
        userId: string
        updated_at: number
        betaChannel: boolean
    } | null> {
        requireUserId(userId)
        if (this.canUseRpc()) {
            const { data, error } = await this.getRpcClient<
                UserProfileVersionRpcRow[]
            >().rpc('memex_get_current_user_profile_version', {})

            if (error) {
                throw error
            }

            const row = data?.[0]
            if (!row || typeof row.user_id !== 'string') {
                return null
            }

            const updatedAt =
                typeof row.updated_at === 'string'
                    ? Date.parse(row.updated_at)
                    : Number.NaN

            return {
                userId: row.user_id,
                updated_at: Number.isFinite(updatedAt) ? updatedAt : 0,
                betaChannel: row.beta_channel === true,
            }
        }

        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('id, updated_at, beta_channel')
            .eq('id', userId)
            .maybeSingle()

        if (error || !data) {
            return null
        }

        const updatedAt =
            typeof data.updated_at === 'string'
                ? Date.parse(data.updated_at)
                : Number.NaN

        return {
            userId: data.id,
            updated_at: Number.isFinite(updatedAt) ? updatedAt : 0,
            betaChannel: data.beta_channel === true,
        }
    }

    async getCurrentUserMemexHandle(userId: string): Promise<{
        userId: string
        memexHandle: string | null
    } | null> {
        requireUserId(userId)
        if (this.canUseRpc()) {
            const { data, error } = await this.getRpcClient<
                UserMemexHandleRpcRow[]
            >().rpc('memex_get_current_user_memex_handle', {})

            if (error) {
                throw error
            }

            const row = data?.[0]
            if (!row || typeof row.user_id !== 'string') {
                return null
            }

            return {
                userId: row.user_id,
                memexHandle:
                    typeof row.memex_handle === 'string'
                        ? row.memex_handle
                        : null,
            }
        }

        const { data, error } = await this.deps.storage
            .from('user_public_profiles')
            .select('user_id, memex_handle')
            .eq('user_id', userId)
            .maybeSingle()

        if (error || !data) {
            return null
        }

        return {
            userId: data.user_id,
            memexHandle:
                typeof data.memex_handle === 'string'
                    ? data.memex_handle
                    : null,
        }
    }

    async getCurrentUserEntitlement(
        userId: string,
    ): Promise<UsageEntitlement | null> {
        requireUserId(userId)
        if (!this.canUseRpc()) {
            return this.getEntitlement(userId)
        }

        const { data, error } = await this.getRpcClient<unknown>().rpc(
            'memex_get_current_user_entitlements',
            {},
        )

        if (error) {
            throw error
        }

        return mapEntitlements(data) ?? null
    }

    async getCurrentUserSettings(userId: string): Promise<UserSettings | null> {
        requireUserId(userId)
        if (!this.canUseRpc()) {
            return this.getUserSettingsForSettingsRoute(userId)
        }

        const { data, error } = await this.getRpcClient<unknown>().rpc(
            'memex_get_current_user_settings',
            // The default shortlist lives in the app constants, so the read
            // passes it in to join the shortlist's catalog details.
            {
                p_default_openrouter_model_ids:
                    DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
            },
        )

        if (error) {
            throw error
        }

        return data == null
            ? null
            : sanitizeOpenRouterApiKeyForClientSettings(
                  data as Record<string, unknown> | null | undefined,
              )
    }

    private async getPublicProfileRowByUserId(
        userId: string,
    ): Promise<UserPublicProfileRow | null> {
        const { data, error } = await this.deps.storage
            .from('user_public_profiles')
            .select('*')
            .eq('user_id', userId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return (data as UserPublicProfileRow | null) ?? null
    }

    private async getPublicProfileRowsByUserIds(
        userIds: string[],
    ): Promise<Map<string, UserPublicProfileRow>> {
        if (userIds.length === 0) {
            return new Map()
        }

        const { data, error } = await this.deps.storage
            .from('user_public_profiles')
            .select('*')
            .in('user_id', userIds)

        if (error) {
            throw error
        }

        return new Map(
            ((data ?? []) as UserPublicProfileRow[]).map((row) => [
                row.user_id,
                row,
            ]),
        )
    }

    private async findUserIdByTwitterUserId(
        twitterUserId: string,
    ): Promise<string | null> {
        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('id')
            .eq('twitter_user_id', twitterUserId)
            .maybeSingle()

        if (error) {
            throw error
        }

        if (!data) {
            return null
        }

        return data.id
    }

    private async findUserIdsByTwitterHandle(
        twitterHandle: string,
    ): Promise<string[]> {
        if (this.canUseRpc()) {
            const { data, error } = await this.getRpcClient<
                XHandleLookupRpcRow[]
            >().rpc('find_user_public_profile_ids_by_x_handle', {
                p_handle: twitterHandle,
                p_limit: 10,
            })

            if (error) {
                throw error
            }

            return (data ?? [])
                .map((row) => row.user_id)
                .filter(
                    (userId): userId is string => typeof userId === 'string',
                )
        }

        const { data, error } = await this.deps.storage
            .from('user_public_profiles')
            .select('user_id, metadata')
            .ilike('metadata->x_com->>handle', twitterHandle)
            .limit(10)

        if (error || !data) {
            return []
        }

        return (data as Array<{ user_id: string; metadata: unknown }>)
            .filter(
                (row) =>
                    getTwitterHandleFromPublicProfileMetadata(row.metadata) ===
                    twitterHandle,
            )
            .map((row) => row.user_id)
    }

    private async runEntitlementRpcWithRetry<Row>(params: {
        run: () => Promise<{ data: Row[] | null; error: unknown }>
    }): Promise<Row[] | null> {
        for (
            let attempt = 1;
            attempt <= ENTITLEMENT_RPC_MAX_ATTEMPTS;
            attempt++
        ) {
            const { data, error } = await params.run()
            if (!error) {
                return data
            }

            if (
                !isRetryableEntitlementRpcError(error) ||
                attempt === ENTITLEMENT_RPC_MAX_ATTEMPTS
            ) {
                throw error
            }

            await new Promise<void>((resolve) => {
                setTimeout(resolve, ENTITLEMENT_RPC_RETRY_BACKOFF_MS * attempt)
            })
        }

        return null
    }

    private async patchEntitlementsViaRpc(
        params: PatchUserEntitlementsInput,
    ): Promise<UsageEntitlement> {
        const rpcClient = this.deps.storage as typeof this.deps.storage & {
            rpc: (
                fn: string,
                args: Record<string, unknown>,
            ) => Promise<{
                data: PatchEntitlementsRpcRow[] | null
                error: unknown
            }>
        }

        const data = await this.runEntitlementRpcWithRetry({
            run: () =>
                rpcClient.rpc('memex_patch_user_entitlements', {
                    p_user_id: params.userId,
                    p_usage_balance_payg_micros_delta:
                        params.usageBalancePaygMicrosDelta ?? 0,
                    p_usage_balance_subscription_micros_delta:
                        params.usageBalanceSubscriptionMicrosDelta ?? 0,
                    p_set_usage_balance_payg_micros:
                        params.setUsageBalancePaygMicros ?? null,
                    p_set_usage_balance_subscription_micros:
                        params.setUsageBalanceSubscriptionMicros ?? null,
                    p_status: params.status ?? null,
                    p_lemonsqueezy_id: params.lemonsqueezyId ?? null,
                    p_current_plan_id: params.currentPlanId ?? null,
                    p_updated_at_ms: params.updatedAt ?? null,
                    p_self_host_preordered_at_ms:
                        params.selfHostPreorderedAt ?? null,
                }),
        })

        const row = data?.[0]
        if (!row) {
            throw new Error('Entitlement patch RPC returned no data')
        }
        this.clearUserCache(params.userId)

        return {
            createdAt: Number(
                row.created_at_ms ?? params.updatedAt ?? Date.now(),
            ),
            updatedAt: Number(
                row.updated_at_ms ?? params.updatedAt ?? Date.now(),
            ),
            status:
                row.status === 'cancelled'
                    ? 'cancelled'
                    : row.status === 'pristine'
                      ? 'pristine'
                      : 'active',
            lemonsqueezyId: row.lemonsqueezy_id ?? undefined,
            currentPlanId: resolveStoredBillingPlanId(row.current_plan_id),
            usageBalancePaygMicros: normalizeUsageMicros(
                Number(row.usage_balance_payg_micros ?? 0),
            ),
            usageBalanceSubscriptionMicros: normalizeUsageMicros(
                Number(row.usage_balance_subscription_micros ?? 0),
            ),
        }
    }

    async createUser(user: {
        email: string
        id: string
        name?: string | null
        bio?: string | null
        memexHandle?: string | null
        socialLinks?: UserProfileSocialLinks
        picture?: string | null
        featurebaseJwtToken?: string | null
        featurebaseSignedUp?: boolean
        betaChannel?: boolean
        twitterUserId?: string | null
        twitterHandle?: string | null
        twitterProfile?: Partial<UserTwitterProfileMetadata> | null
        isTwitterBotPlaceholder?: boolean
        likelyTimeZone?: string | null
        likelyTimeZoneSource?: string | null
        signupIpAddress?: string | null
        signupIpAddressSource?: string | null
        settings?: UserSettings
        entitlements?: UsageEntitlement
        onboardingPath?: OnboardingPathDoc
        now?: number
    }): Promise<CreateResult> {
        const now = getNowIso(user.now)
        const row: TablesInsert<'user_profiles'> = {
            id: user.id,
            email: user.email,
            picture: user.picture ?? null,
            featurebase_jwt_token: user.featurebaseJwtToken ?? null,
            featurebase_signed_up: user.featurebaseSignedUp ?? false,
            beta_channel: user.betaChannel ?? false,
            twitter_user_id: user.twitterUserId ?? null,
            is_twitter_bot_placeholder: user.isTwitterBotPlaceholder ?? false,
            likely_time_zone: user.likelyTimeZone ?? null,
            likely_time_zone_source: user.likelyTimeZoneSource ?? null,
            signup_ip_address: user.signupIpAddress ?? null,
            signup_ip_address_source: user.signupIpAddressSource ?? null,
            settings: serializeUserSettingsForStorage(
                user.settings,
            ) as TablesInsert<'user_profiles'>['settings'],
            entitlements: (user.entitlements ??
                {}) as TablesInsert<'user_profiles'>['entitlements'],
            onboarding_path: (user.onboardingPath ??
                {}) as TablesInsert<'user_profiles'>['onboarding_path'],
            created_at: now,
            updated_at: now,
        }
        const publicProfileRow = {
            user_id: user.id,
            display_name: user.name ?? null,
            bio: user.bio ?? null,
            memex_handle: normalizeNullableString(user.memexHandle),
            metadata: serializeUserPublicProfileMetadata({
                socialLinks: user.socialLinks,
                twitterHandle: user.twitterHandle,
                twitterUserId: user.twitterUserId,
                twitterProfile: user.twitterProfile,
            }),
            created_at: now,
            updated_at: now,
        }
        const maxAttempts = 50
        let omitOnboardingPath = false
        let omitFeaturebaseSignedUp = false
        let omitBetaChannel = false
        let omitSignupLocationMetadata = false

        const buildPrivateProfileRow = () => {
            const nextRow: TablesInsert<'user_profiles'> = { ...row }
            if (omitOnboardingPath) {
                delete nextRow.onboarding_path
            }
            if (omitFeaturebaseSignedUp) {
                delete nextRow.featurebase_signed_up
            }
            if (omitBetaChannel) {
                delete nextRow.beta_channel
            }
            if (omitSignupLocationMetadata) {
                delete nextRow.likely_time_zone
                delete nextRow.likely_time_zone_source
                delete nextRow.signup_ip_address
                delete nextRow.signup_ip_address_source
            }
            return nextRow
        }

        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
            let error: unknown = null
            while (true) {
                ;({ error } = await this.deps.storage
                    .from('user_profiles')
                    .upsert(buildPrivateProfileRow()))

                if (
                    error &&
                    isMissingOnboardingPathColumnError(error) &&
                    !omitOnboardingPath
                ) {
                    console.warn(
                        'user_profiles.onboarding_path missing in schema; retrying createUser without onboarding_path',
                    )
                    omitOnboardingPath = true
                    continue
                }
                if (
                    error &&
                    isMissingFeaturebaseSignedUpColumnError(error) &&
                    !omitFeaturebaseSignedUp
                ) {
                    omitFeaturebaseSignedUp = true
                    continue
                }
                if (
                    error &&
                    isMissingBetaChannelColumnError(error) &&
                    !omitBetaChannel
                ) {
                    omitBetaChannel = true
                    continue
                }
                if (
                    error &&
                    isMissingSignupLocationMetadataColumnError(error) &&
                    !omitSignupLocationMetadata
                ) {
                    omitSignupLocationMetadata = true
                    continue
                }
                break
            }
            if (!error) {
                const { error: publicProfileError } = await this.deps.storage
                    .from('user_public_profiles')
                    .upsert(publicProfileRow, { onConflict: 'user_id' })
                if (publicProfileError) {
                    throw publicProfileError
                }

                this.clearUserCache(user.id)
                return { id: user.id }
            }

            if (
                !isUserProfileProvisioningDelayError(error) ||
                attempt === maxAttempts - 1
            ) {
                const errorDetails =
                    error && typeof error === 'object'
                        ? (error as { message?: unknown; code?: unknown })
                        : {}
                console.error(
                    'Failed to create user in database:',
                    JSON.stringify(error, null, 2),
                )
                throw new Error(
                    `Failed to create user: ${errorDetails.message || errorDetails.code || JSON.stringify(error)}`,
                )
            }

            await new Promise((resolve) => setTimeout(resolve, 200))
        }

        return { id: user.id }
    }

    async userExists(userId: string): Promise<boolean> {
        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('id')
            .eq('id', userId)
            .maybeSingle()
        return !!data
    }

    async updateUser(
        userId: string,
        userData: Partial<UserDoc>,
    ): Promise<void> {
        this.clearUserCache(userId)
        const { updated_at, created_at, id, ...rest } = userData

        const privateUpdates: Record<string, unknown> = {
            updated_at: getNowIso(),
        }
        const publicUpdates: TablesInsert<'user_public_profiles'> = {
            user_id: userId,
            updated_at: getNowIso(),
        }
        let shouldUpdatePrivateProfile = false
        let shouldUpdatePublicProfile = false
        let shouldUpdatePublicMetadata = false

        if (rest.email !== undefined) {
            privateUpdates.email = rest.email
            shouldUpdatePrivateProfile = true
        }
        if (rest.name !== undefined) {
            publicUpdates.display_name = rest.name
            shouldUpdatePublicProfile = true
        }
        if (rest.bio !== undefined) {
            publicUpdates.bio = rest.bio
            shouldUpdatePublicProfile = true
        }
        if (rest.memexHandle !== undefined) {
            publicUpdates.memex_handle = normalizeNullableString(
                rest.memexHandle,
            )
            shouldUpdatePublicProfile = true
        }
        if (rest.socialLinks !== undefined) {
            shouldUpdatePublicProfile = true
            shouldUpdatePublicMetadata = true
        }
        if (rest.picture !== undefined) {
            privateUpdates.picture = rest.picture
            shouldUpdatePrivateProfile = true
        }
        if (rest.featurebaseJwtToken !== undefined) {
            privateUpdates.featurebase_jwt_token = rest.featurebaseJwtToken
            shouldUpdatePrivateProfile = true
        }
        if (rest.featurebaseSignedUp !== undefined) {
            privateUpdates.featurebase_signed_up = rest.featurebaseSignedUp
            shouldUpdatePrivateProfile = true
        }
        if (rest.betaChannel !== undefined) {
            privateUpdates.beta_channel = rest.betaChannel
            shouldUpdatePrivateProfile = true
        }
        if (rest.twitterUserId !== undefined) {
            privateUpdates.twitter_user_id = rest.twitterUserId
            shouldUpdatePrivateProfile = true
            shouldUpdatePublicProfile = true
            shouldUpdatePublicMetadata = true
        }
        if (rest.twitterHandle !== undefined) {
            shouldUpdatePublicProfile = true
            shouldUpdatePublicMetadata = true
        }
        if (rest.twitterProfile !== undefined) {
            shouldUpdatePublicProfile = true
            shouldUpdatePublicMetadata = true
        }
        if (rest.isTwitterBotPlaceholder !== undefined) {
            privateUpdates.is_twitter_bot_placeholder =
                rest.isTwitterBotPlaceholder
            shouldUpdatePrivateProfile = true
        }
        if (rest.settings !== undefined) {
            privateUpdates.settings = rest.settings
            shouldUpdatePrivateProfile = true
        }
        if (rest.entitlements !== undefined) {
            privateUpdates.entitlements = rest.entitlements
            shouldUpdatePrivateProfile = true
        }
        if (rest.onboardingPath !== undefined) {
            privateUpdates.onboarding_path = rest.onboardingPath
            shouldUpdatePrivateProfile = true
        }

        if (shouldUpdatePublicMetadata) {
            const currentPublicProfile =
                await this.getPublicProfileRowByUserId(userId)
            publicUpdates.metadata = serializeUserPublicProfileMetadata({
                socialLinks:
                    rest.socialLinks !== undefined
                        ? rest.socialLinks
                        : mapUserPublicProfileSocialLinks(
                              currentPublicProfile?.metadata,
                          ),
                twitterHandle:
                    rest.twitterHandle !== undefined
                        ? rest.twitterHandle
                        : getTwitterHandleFromPublicProfileMetadata(
                              currentPublicProfile?.metadata,
                          ),
                twitterUserId:
                    rest.twitterUserId !== undefined
                        ? rest.twitterUserId
                        : normalizeUserTwitterProfileMetadata(
                              currentPublicProfile?.metadata,
                          ).userId,
                twitterProfile: rest.twitterProfile,
                currentMetadata: currentPublicProfile?.metadata,
            })
        }

        const shouldTouchPrivateProfileAfterPublicUpdate =
            shouldUpdatePublicProfile && !shouldUpdatePrivateProfile

        if (shouldUpdatePrivateProfile) {
            const legacyUpdate = { ...privateUpdates }
            while (true) {
                const { error } = await this.deps.storage
                    .from('user_profiles')
                    .update(legacyUpdate)
                    .eq('id', userId)
                if (
                    error &&
                    isMissingOnboardingPathColumnError(error) &&
                    'onboarding_path' in legacyUpdate
                ) {
                    console.warn(
                        'user_profiles.onboarding_path missing in schema; retrying updateUser without onboarding_path',
                    )
                    delete legacyUpdate.onboarding_path
                    continue
                }
                if (
                    error &&
                    isMissingFeaturebaseSignedUpColumnError(error) &&
                    'featurebase_signed_up' in legacyUpdate
                ) {
                    delete legacyUpdate.featurebase_signed_up
                    continue
                }
                if (
                    error &&
                    isMissingBetaChannelColumnError(error) &&
                    'beta_channel' in legacyUpdate
                ) {
                    delete legacyUpdate.beta_channel
                    continue
                }
                if (error) {
                    throw error
                }
                break
            }

            if (
                Object.keys(legacyUpdate).length === 1 &&
                legacyUpdate.updated_at
            ) {
                shouldUpdatePrivateProfile = false
            }
        }

        if (shouldUpdatePublicProfile) {
            const { error } = await this.deps.storage
                .from('user_public_profiles')
                .upsert(publicUpdates, { onConflict: 'user_id' })
            if (error) {
                throw error
            }
        }

        if (shouldTouchPrivateProfileAfterPublicUpdate) {
            const { error } = await this.deps.storage
                .from('user_profiles')
                .update(privateUpdates)
                .eq('id', userId)
            if (error) {
                throw error
            }
        }

        this.clearUserCache(userId)
    }

    async deleteUserData(userId: string): Promise<void> {
        this.clearUserCache(userId)
        const { error } = await this.deps.storage
            .from('user_profiles')
            .delete()
            .eq('id', userId)
        if (error) {
            throw error
        }
        this.clearUserCache(userId)
    }

    async getUserByEmail(email: string): Promise<UserDoc | null> {
        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('id')
            .eq('email', email)
            .maybeSingle()

        if (error || !data) {
            return null
        }

        return this.getUser(data.id)
    }

    async getUserByTwitterUserId(
        twitterUserId: string,
    ): Promise<UserDoc | null> {
        const normalizedTwitterUserId = twitterUserId.trim()
        if (!normalizedTwitterUserId) {
            return null
        }

        const userId = await this.findUserIdByTwitterUserId(
            normalizedTwitterUserId,
        )

        return userId ? this.getUser(userId) : null
    }

    async getUsersByTwitterHandle(twitterHandle: string): Promise<UserDoc[]> {
        const normalizedTwitterHandle = normalizeTwitterHandle(twitterHandle)
        if (!normalizedTwitterHandle) {
            return []
        }

        const userIds = await this.findUserIdsByTwitterHandle(
            normalizedTwitterHandle,
        )
        const users = await Promise.all(
            userIds.map((userId) => this.getUserWithPublicProfile(userId)),
        )

        return users.filter((user): user is UserDoc => user != null)
    }

    async getUserWithPublicProfile(userId: string): Promise<UserDoc | null> {
        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('*')
            .eq('id', userId)
            .maybeSingle()
        if (error) {
            console.error(
                'Failed to get user from database:',
                JSON.stringify(error, null, 2),
            )
            throw new Error(
                `Failed to get user: ${error.message || error.code || JSON.stringify(error)}`,
            )
        }
        if (!data) {
            return null
        }
        const publicProfile = await this.getPublicProfileRowByUserId(userId)
        return this.mapRowsToUserDoc(data, publicProfile)
    }

    async getUser(userId: string): Promise<UserDoc | null> {
        const cachedUser = this.userByIdCache.get(userId)
        if (cachedUser) {
            return cachedUser
        }

        const userPromise = this.getUserUncached(userId)
            .then((user) => {
                if (!user) {
                    this.clearUserCache(userId)
                }
                return user
            })
            .catch((error) => {
                this.clearUserCache(userId)
                throw error
            })
        this.userByIdCache.set(userId, userPromise)
        return userPromise
    }

    private async getUserUncached(userId: string): Promise<UserDoc | null> {
        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('*')
            .eq('id', userId)
            .maybeSingle()
        if (error) {
            console.error(
                'Failed to get user from database:',
                JSON.stringify(error, null, 2),
            )
            throw new Error(
                `Failed to get user: ${error.message || error.code || JSON.stringify(error)}`,
            )
        }
        if (!data) {
            return null
        }
        return this.mapRowsToUserDoc(data)
    }

    async getPublicUserProfilesByIds(
        userIds: string[],
    ): Promise<PublicUserProfile[]> {
        const normalizedUserIds = [
            ...new Set(
                userIds
                    .map((userId) => userId.trim())
                    .filter((userId) => userId.length > 0),
            ),
        ]

        if (normalizedUserIds.length === 0) {
            return []
        }

        const publicProfiles =
            await this.getPublicProfileRowsByUserIds(normalizedUserIds)

        return normalizedUserIds
            .map((userId) => publicProfiles.get(userId))
            .filter((row): row is UserPublicProfileRow => row != null)
            .map(mapPublicProfileRowToPublicUserProfile)
    }

    async fetchProfile(userId: string): Promise<PublicUserProfile | null> {
        const normalizedUserId = userId.trim()
        if (!normalizedUserId) {
            return null
        }

        const profile = await this.getPublicProfileRowByUserId(normalizedUserId)
        return profile ? mapPublicProfileRowToPublicUserProfile(profile) : null
    }

    async isMemexHandleAvailable(params: {
        handle: string
        currentUserId?: string | null
    }): Promise<boolean> {
        const normalizedHandle = params.handle.trim()
        if (!normalizedHandle || !this.canUseRpc()) {
            return false
        }

        const rpcClient = this.deps.storage as typeof this.deps.storage & {
            rpc: (
                fn: string,
                args: Record<string, unknown>,
            ) => Promise<{
                data: boolean | null
                error: unknown
            }>
        }

        const { data, error } = await rpcClient.rpc(
            'is_memex_handle_available',
            {
                p_handle: normalizedHandle,
                p_current_user_id: params.currentUserId ?? null,
            },
        )

        if (error) {
            if (isMissingMemexHandleAvailabilityRpcError(error)) {
                throw new Error(
                    'Memex handle availability RPC is unavailable. Apply the database migration and reload the PostgREST schema cache.',
                )
            }

            console.error(
                'Failed to check Memex handle availability:',
                JSON.stringify(error, null, 2),
            )
            throw new Error(
                `Failed to check Memex handle availability: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
            )
        }

        return data === true
    }

    async findUserIdByApiKey(apiKey: string): Promise<string | null> {
        const normalizedApiKey = apiKey.trim()
        if (!normalizedApiKey) {
            return null
        }

        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('id')
            .eq('settings->mcpServer->>apiKey', normalizedApiKey)
            .limit(2)

        if (error) {
            throw error
        }

        if (!data || data.length === 0) {
            return null
        }

        if (data.length > 1) {
            throw new Error('API key matched multiple users')
        }

        const userId = data[0]?.id
        return typeof userId === 'string' && userId.trim().length > 0
            ? userId
            : null
    }

    async getUserSettings(userId: string): Promise<UserSettings | null> {
        const userDoc = await this.getUser(userId)
        return userDoc?.settings ?? null
    }

    async getUserSettingsForSettingsRoute(
        userId: string,
    ): Promise<UserSettings | null> {
        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('settings')
            .eq('id', userId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data?.settings == null
            ? null
            : hydrateUserSettingsFromStorage(
                  data.settings as Record<string, unknown> | null | undefined,
              )
    }

    async setUserSettings(
        userId: string,
        settings: UserSettings,
        options?: { preserveSensitiveSettings?: boolean },
    ): Promise<void> {
        const currentSettings = (await this.getUserSettingsForSettingsRoute(
            userId,
        )) as Record<string, unknown> | null
        const serializedSettings = serializeUserSettingsForStorage(settings)
        const nextSettings =
            options?.preserveSensitiveSettings === false
                ? preserveHiddenOpenRouterApiKey({
                      currentSettings,
                      nextSettings: serializedSettings,
                  })
                : preserveSensitiveUserSettings({
                      currentSettings,
                      nextSettings: serializedSettings,
                  })

        await this.updateUser(userId, {
            settings: preserveSystemSettings({
                currentSettings,
                nextSettings,
            }) as unknown as UserSettings,
        })
    }

    async updateUserSettings(
        userId: string,
        settings: Partial<UserSettings>,
    ): Promise<void> {
        const currentSettings =
            await this.getUserSettingsForSettingsRoute(userId)
        const newSettings = preserveSystemSettings({
            currentSettings: currentSettings as Record<string, unknown> | null,
            nextSettings: preserveSensitiveUserSettings({
                currentSettings: currentSettings as Record<
                    string,
                    unknown
                > | null,
                nextSettings: serializeUserSettingsForStorage({
                    ...(currentSettings || {}),
                    ...settings,
                } as UserSettings),
            }),
        })
        await this.updateUser(userId, {
            settings: newSettings as unknown as UserSettings,
        })
    }

    async getEntitlement(userId: string): Promise<UsageEntitlement | null> {
        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('entitlements')
            .eq('id', userId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return mapEntitlements(data?.entitlements) ?? null
    }

    async getEntitlementResolution(
        userId: string,
    ): Promise<EntitlementResolution> {
        const { data, error } = await this.deps.storage
            .from('user_profiles')
            .select('entitlements')
            .eq('id', userId)
            .maybeSingle()

        if (error) {
            throw error
        }

        if (!data) {
            return {
                status: 'missing_profile',
                entitlement: null,
            }
        }

        const entitlement = mapEntitlements(data.entitlements)
        if (!entitlement) {
            return {
                status: 'missing_entitlements',
                entitlement: null,
            }
        }

        return {
            status: 'ok',
            entitlement,
        }
    }

    async consumeUsageBalanceAtomically(input: {
        userId: string
        usageMicros: number
        now?: number
    }): Promise<ConsumeUserUsageBalanceResult> {
        if (!this.canUseRpc()) {
            throw new Error('Atomic entitlement RPCs are unavailable')
        }

        const rpcClient = this.deps.storage as typeof this.deps.storage & {
            rpc: (
                fn: string,
                args: Record<string, unknown>,
            ) => Promise<{
                data: ConsumeUsageBalanceRpcRow[] | null
                error: unknown
            }>
        }

        const data = await this.runEntitlementRpcWithRetry({
            run: () =>
                rpcClient.rpc('memex_consume_user_usage_balance', {
                    p_user_id: input.userId,
                    p_usage_micros: input.usageMicros,
                    p_updated_at_ms: input.now ?? null,
                }),
        })

        const row = data?.[0]
        if (!row) {
            throw new Error('Usage balance consumption RPC returned no data')
        }
        if (row.success === true) {
            this.clearUserCache(input.userId)
        }

        return {
            success: row.success === true,
            reason:
                row.reason === 'insufficient_usage_balance' ||
                row.reason === 'missing_profile' ||
                row.reason === 'missing_entitlements'
                    ? row.reason
                    : 'ok',
            remainingUsageBalance: {
                usageBalancePaygMicros: normalizeUsageMicros(
                    Number(row.usage_balance_payg_micros ?? 0),
                ),
                usageBalanceSubscriptionMicros: normalizeUsageMicros(
                    Number(row.usage_balance_subscription_micros ?? 0),
                ),
            },
        }
    }

    async patchEntitlementAtomically(
        params: PatchUserEntitlementsInput,
    ): Promise<UsageEntitlement> {
        if (!this.canUseRpc()) {
            throw new Error('Atomic entitlement RPCs are unavailable')
        }

        return this.patchEntitlementsViaRpc(params)
    }

    async updateEntitlement(
        userId: string,
        entitlement: Partial<UsageEntitlement>,
    ): Promise<void> {
        const currentEntitlement = await this.getEntitlement(userId)
        const newEntitlement = {
            ...(currentEntitlement || {}),
            ...entitlement,
        } as UsageEntitlement
        await this.updateUser(userId, { entitlements: newEntitlement })
    }

    async addSubscriptionUsageBalance(
        userId: string,
        usageMicros: number,
        options?: {
            currentPlanId?: PatchUserEntitlementsInput['currentPlanId']
        },
    ): Promise<void> {
        await this.patchEntitlementAtomically({
            userId,
            usageBalanceSubscriptionMicrosDelta: usageMicros,
            status: 'active',
            currentPlanId: options?.currentPlanId,
            updatedAt: Date.now(),
        })
    }

    async addPayAsYouGoUsageBalance(
        userId: string,
        usageMicros: number,
        options?: {
            currentPlanId?: PatchUserEntitlementsInput['currentPlanId']
        },
    ): Promise<void> {
        await this.patchEntitlementAtomically({
            userId,
            usageBalancePaygMicrosDelta: usageMicros,
            currentPlanId: options?.currentPlanId,
            updatedAt: Date.now(),
        })
    }

    async setLemonSqueezyId(
        userId: string,
        lemonsqueezyId: string,
    ): Promise<void> {
        await this.patchEntitlementAtomically({
            userId,
            lemonsqueezyId,
            updatedAt: Date.now(),
        })
    }

    async setSubscriptionId(
        userId: string,
        lemonsqueezyId: string,
    ): Promise<void> {
        await this.setLemonSqueezyId(userId, lemonsqueezyId)
    }

    async cancelSubscription(userId: string): Promise<void> {
        await this.patchEntitlementAtomically({
            userId,
            status: 'cancelled',
            updatedAt: Date.now(),
        })
    }
}

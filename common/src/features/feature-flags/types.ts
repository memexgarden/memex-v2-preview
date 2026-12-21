import type { BillingPlanId } from '@app/common/features/entitlements/types'

export type FeatureFlagId = string
export type FeatureFlagChannel = 'admin' | 'privateBeta' | 'publicBeta'

export interface FeatureFlagDefinition {
    id: FeatureFlagId
    label: string
    description?: string
    channel?: FeatureFlagChannel
    adminOnly?: boolean
    allowedPlanIds?: BillingPlanId[]
}

export type FeatureFlagSettingsConfig = Record<FeatureFlagId, boolean>

export const FEATURE_FLAGS_SETTINGS_ID = 'featureFlags' as const

export const KINDLE_IMPORT_FEATURE_FLAG_ID = 'kindleImport' as const
export const SHARING_VIEWS_FEATURE_FLAG_ID = 'sharingViews' as const
export const NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID =
    'namedEntityIndexing' as const
export const X_SYNC_FEATURE_FLAG_ID = 'xSync' as const
export const FEATURE_FLAG_ADMIN_CHANNEL = 'admin' as const
export const FEATURE_FLAG_PRIVATE_BETA_CHANNEL = 'privateBeta' as const
export const FEATURE_FLAG_PUBLIC_BETA_CHANNEL = 'publicBeta' as const

export const FEATURE_FLAG_DEFINITIONS = [
    {
        id: NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
        label: 'Named entity indexing',
        description: 'Extract named entities from new content.',
        channel: FEATURE_FLAG_PRIVATE_BETA_CHANNEL,
    },
    {
        id: X_SYNC_FEATURE_FLAG_ID,
        label: 'X sync',
        description: 'Sync bookmarks, likes and posts from X.',
        channel: FEATURE_FLAG_PRIVATE_BETA_CHANNEL,
    },
    {
        id: KINDLE_IMPORT_FEATURE_FLAG_ID,
        label: 'Kindle import',
        description: 'Kindle settings and integrations.',
        channel: FEATURE_FLAG_PRIVATE_BETA_CHANNEL,
    },
    {
        id: SHARING_VIEWS_FEATURE_FLAG_ID,
        label: 'Sharing views',
        description: 'Share saved views.',
        channel: FEATURE_FLAG_PRIVATE_BETA_CHANNEL,
    },
] as const satisfies readonly FeatureFlagDefinition[]

export function normalizeFeatureFlagSettingsConfig(
    value: unknown,
    definitions: readonly FeatureFlagDefinition[] = FEATURE_FLAG_DEFINITIONS,
): FeatureFlagSettingsConfig {
    const stored =
        value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {}

    return Object.fromEntries(
        definitions.map((definition) => [
            definition.id,
            stored[definition.id] === true,
        ]),
    )
}

export function serializeFeatureFlagSettingsConfig(params: {
    config?: FeatureFlagSettingsConfig | null
    definitions?: readonly FeatureFlagDefinition[]
}): FeatureFlagSettingsConfig {
    const definitions = params.definitions ?? FEATURE_FLAG_DEFINITIONS
    return Object.fromEntries(
        definitions.map((definition) => [
            definition.id,
            params.config?.[definition.id] === true,
        ]),
    )
}

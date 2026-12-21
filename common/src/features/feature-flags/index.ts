import type {
    BillingPlanId,
    UsageEntitlement,
} from '@app/common/features/entitlements/types'
import type { RuntimeConfig } from '../../services/runtime-config'

import {
    FEATURE_FLAG_ADMIN_CHANNEL,
    FEATURE_FLAG_DEFINITIONS,
    FEATURE_FLAG_PRIVATE_BETA_CHANNEL,
    FEATURE_FLAG_PUBLIC_BETA_CHANNEL,
    type FeatureFlagChannel,
    type FeatureFlagDefinition,
    type FeatureFlagId,
    type FeatureFlagSettingsConfig,
} from './types'

export {
    type FeatureFlagId,
    type FeatureFlagChannel,
    type FeatureFlagDefinition,
    type FeatureFlagSettingsConfig,
    FEATURE_FLAGS_SETTINGS_ID,
    KINDLE_IMPORT_FEATURE_FLAG_ID,
    SHARING_VIEWS_FEATURE_FLAG_ID,
    NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
    X_SYNC_FEATURE_FLAG_ID,
    FEATURE_FLAG_ADMIN_CHANNEL,
    FEATURE_FLAG_PRIVATE_BETA_CHANNEL,
    FEATURE_FLAG_PUBLIC_BETA_CHANNEL,
    FEATURE_FLAG_DEFINITIONS,
    normalizeFeatureFlagSettingsConfig,
    serializeFeatureFlagSettingsConfig,
} from './types'

export interface FeatureFlagAccessContext {
    isAdmin?: boolean | null
    betaChannel?: boolean | null
    entitlements?: UsageEntitlement | null
    isDevMode?: boolean
}

export interface FeatureFlagAccessUser {
    isAdmin?: boolean | null
    betaChannel?: boolean | null
    entitlements?: UsageEntitlement | null
}

export function createFeatureFlagAccessContext(params: {
    user?: FeatureFlagAccessUser | null
    runtimeConfig: Pick<RuntimeConfig, 'isEmulator'>
}): FeatureFlagAccessContext {
    return {
        isAdmin: params.user?.isAdmin,
        betaChannel: params.user?.betaChannel,
        entitlements: params.user?.entitlements ?? null,
        isDevMode: params.runtimeConfig.isEmulator,
    }
}

export interface ResolvedFeatureFlagState {
    definition: FeatureFlagDefinition
    savedEnabled: boolean
    effectiveEnabled: boolean
    visibleInSettings: boolean
    canManage: boolean
    displayChecked: boolean
}

export function isFeatureFlagAdmin(params: {
    isAdmin?: boolean | null
    isDevMode?: boolean
}): boolean {
    return params.isDevMode === true || params.isAdmin === true
}

export function resolveFeatureFlagChannel(
    definition: FeatureFlagDefinition,
): FeatureFlagChannel {
    if (definition.channel) {
        return definition.channel
    }

    return definition.adminOnly
        ? FEATURE_FLAG_ADMIN_CHANNEL
        : FEATURE_FLAG_PUBLIC_BETA_CHANNEL
}

export function canAccessFeatureFlagChannel(params: {
    channel: FeatureFlagChannel
    context: FeatureFlagAccessContext
}): boolean {
    switch (params.channel) {
        case FEATURE_FLAG_ADMIN_CHANNEL:
            return isFeatureFlagAdmin(params.context)
        case FEATURE_FLAG_PRIVATE_BETA_CHANNEL:
            return (
                isFeatureFlagAdmin(params.context) ||
                params.context.betaChannel === true
            )
        case FEATURE_FLAG_PUBLIC_BETA_CHANNEL:
            return true
    }
}

export function createDefaultFeatureFlagSettingsConfig(
    definitions: readonly FeatureFlagDefinition[] = FEATURE_FLAG_DEFINITIONS,
): FeatureFlagSettingsConfig {
    return Object.fromEntries(
        definitions.map((definition) => [definition.id, false]),
    )
}

export function resolveFeatureFlagDefinition(
    flagId: FeatureFlagId,
    definitions: readonly FeatureFlagDefinition[] = FEATURE_FLAG_DEFINITIONS,
): FeatureFlagDefinition | null {
    return definitions.find((definition) => definition.id === flagId) ?? null
}

export function isFeatureFlagVisibleInSettings(params: {
    definition: FeatureFlagDefinition
    context: FeatureFlagAccessContext
}): boolean {
    return canAccessFeatureFlagChannel({
        channel: resolveFeatureFlagChannel(params.definition),
        context: params.context,
    })
}

export function isFeatureFlagPlanEligible(params: {
    definition: FeatureFlagDefinition
    context: FeatureFlagAccessContext
}): boolean {
    const allowedPlanIds = params.definition.allowedPlanIds
    if (!allowedPlanIds || allowedPlanIds.length === 0) {
        return true
    }

    const currentPlanId = params.context.entitlements?.currentPlanId
    return currentPlanId ? allowedPlanIds.includes(currentPlanId) : false
}

export function resolveFeatureFlagState(params: {
    flagId: FeatureFlagId
    config?: FeatureFlagSettingsConfig | null
    context: FeatureFlagAccessContext
    definitions?: readonly FeatureFlagDefinition[]
}): ResolvedFeatureFlagState | null {
    const definition = resolveFeatureFlagDefinition(
        params.flagId,
        params.definitions,
    )
    if (!definition) {
        return null
    }

    const savedEnabled = params.config?.[definition.id] === true
    const visibleInSettings = isFeatureFlagVisibleInSettings({
        definition,
        context: params.context,
    })
    const planEligible = isFeatureFlagPlanEligible({
        definition,
        context: params.context,
    })
    const canManage = visibleInSettings && planEligible
    const effectiveEnabled = savedEnabled && canManage

    return {
        definition,
        savedEnabled,
        effectiveEnabled,
        visibleInSettings,
        canManage,
        displayChecked: canManage ? savedEnabled : false,
    }
}

export function isFeatureFlagEnabled(params: {
    flagId: FeatureFlagId
    config?: FeatureFlagSettingsConfig | null
    context: FeatureFlagAccessContext
    definitions?: readonly FeatureFlagDefinition[]
}): boolean {
    return (
        resolveFeatureFlagState({
            flagId: params.flagId,
            config: params.config,
            context: params.context,
            definitions: params.definitions,
        })?.effectiveEnabled ?? false
    )
}

export function getVisibleFeatureFlagStates(params: {
    config?: FeatureFlagSettingsConfig | null
    context: FeatureFlagAccessContext
    definitions?: readonly FeatureFlagDefinition[]
}): ResolvedFeatureFlagState[] {
    const definitions = params.definitions ?? FEATURE_FLAG_DEFINITIONS
    return definitions
        .map((definition) =>
            resolveFeatureFlagState({
                flagId: definition.id,
                config: params.config,
                context: params.context,
                definitions,
            }),
        )
        .filter(
            (state): state is ResolvedFeatureFlagState =>
                state != null && state.visibleInSettings,
        )
}

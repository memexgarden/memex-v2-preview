import {
    isFeatureFlagEnabled,
    type FeatureFlagDefinition,
    type FeatureFlagId,
} from '@app/common/features/feature-flags'
import type { UsersStorage } from '@app/common/features/users/storage'
import { isEmulator } from '../../../utils/env'
import { FeatureFlagAccessError } from '../types'

export {
    FEATURE_FLAG_ACCESS_ERROR_CODE,
    FeatureFlagAccessError,
} from '../types'

export interface FeatureFlagsLogicDeps {
    storage: {
        user: Pick<UsersStorage, 'getUser'>
    }
    isDevMode?: boolean
    definitions?: readonly FeatureFlagDefinition[]
}

export class FeatureFlagsLogic {
    constructor(private readonly deps: FeatureFlagsLogicDeps) {}

    async isFeatureEnabledForUser(
        userId: string,
        flagId: FeatureFlagId,
    ): Promise<boolean> {
        const user = await this.deps.storage.user.getUser(userId)
        if (!user) {
            return false
        }

        return isFeatureFlagEnabled({
            flagId,
            config: user.settings?.featureFlags.config,
            context: {
                isAdmin: user.isAdmin,
                betaChannel: user.betaChannel,
                entitlements: user.entitlements,
                isDevMode: this.deps.isDevMode ?? isEmulator(),
            },
            definitions: this.deps.definitions,
        })
    }

    async requireFeatureForUser(
        userId: string,
        flagId: FeatureFlagId,
    ): Promise<void> {
        const enabled = await this.isFeatureEnabledForUser(userId, flagId)
        if (!enabled) {
            throw new FeatureFlagAccessError(flagId)
        }
    }
}

export async function isFeatureEnabledForUser(
    deps: FeatureFlagsLogicDeps,
    userId: string,
    flagId: FeatureFlagId,
): Promise<boolean> {
    return new FeatureFlagsLogic(deps).isFeatureEnabledForUser(userId, flagId)
}

export async function requireFeatureForUser(
    deps: FeatureFlagsLogicDeps,
    userId: string,
    flagId: FeatureFlagId,
): Promise<void> {
    return new FeatureFlagsLogic(deps).requireFeatureForUser(userId, flagId)
}

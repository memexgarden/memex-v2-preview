import type { FeatureFlagId } from '@app/common/features/feature-flags'

export const FEATURE_FLAG_ACCESS_ERROR_CODE = 'FEATURE_FLAG_DISABLED' as const

export class FeatureFlagAccessError extends Error {
    readonly code = FEATURE_FLAG_ACCESS_ERROR_CODE

    constructor(readonly flagId: FeatureFlagId) {
        super(`Feature flag "${flagId}" is not enabled for this user`)
        this.name = 'FeatureFlagAccessError'
    }
}

import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import type { OnboardingPathDoc } from '../types'

export type CompleteOnboardingInput = Record<string, never>

export type CompleteOnboardingOutput = {
    path: OnboardingPathDoc
    entitlements: UsageEntitlement
    bonusUsageBalanceMicros: number
    usageBalanceMicrosGranted: number
    alreadyGranted: boolean
}

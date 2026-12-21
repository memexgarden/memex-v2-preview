import type { BillingPlanId } from '../types'

export interface UsageEntitlement {
    createdAt: number
    updatedAt: number
    status: 'cancelled' | 'active' | 'pristine'
    lemonsqueezyId?: string
    currentPlanId?: BillingPlanId
    usageBalancePaygMicros?: number
    usageBalanceSubscriptionMicros?: number
    selfHostPreorderedAt?: number
    v1CustomerFreeYearGrantedAt?: number
    v1CustomerFreeYearExpiresAt?: number
    v1CustomerFreeYearExpiredAt?: number
    v1CustomerFreeYearBaselineBillingId?: string | null
}

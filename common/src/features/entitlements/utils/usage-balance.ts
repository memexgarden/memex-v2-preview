import type { BillingPlanId, BillingPlanTierId } from '../types'
import { MODEL_CREDIT_MARKUP_MULTIPLIER } from '../ai-billing'
import {
    normalizeUsageMicros,
    USD_MICROS_PER_USD,
    USAGE_BALANCE_EPSILON_MICROS,
    usdToUsageMicros,
} from '@app/common/features/usage-pricing/types'

export {
    normalizeUsageMicros,
    usdToUsageMicros,
} from '@app/common/features/usage-pricing/types'

export const USAGE_MICROS_PER_USD = USD_MICROS_PER_USD

export interface PlanUsageEconomics {
    managedAiMarkupMultiplier: number
    managedAiMarkupRate: number
}

const PLAN_INDEPENDENT_USAGE_ECONOMICS: PlanUsageEconomics = {
    managedAiMarkupMultiplier: MODEL_CREDIT_MARKUP_MULTIPLIER,
    managedAiMarkupRate: MODEL_CREDIT_MARKUP_MULTIPLIER,
}

export const PLAN_USAGE_ECONOMICS_BY_TIER = {
    starter: PLAN_INDEPENDENT_USAGE_ECONOMICS,
    reader: PLAN_INDEPENDENT_USAGE_ECONOMICS,
    unlimited: PLAN_INDEPENDENT_USAGE_ECONOMICS,
    creator: PLAN_INDEPENDENT_USAGE_ECONOMICS,
    analyst: PLAN_INDEPENDENT_USAGE_ECONOMICS,
    byok: PLAN_INDEPENDENT_USAGE_ECONOMICS,
    lifetime: PLAN_INDEPENDENT_USAGE_ECONOMICS,
    credits: PLAN_INDEPENDENT_USAGE_ECONOMICS,
    selfhost: PLAN_INDEPENDENT_USAGE_ECONOMICS,
} as const satisfies Record<BillingPlanTierId, PlanUsageEconomics>

export const DEFAULT_USAGE_BALANCE_TIER_ID: BillingPlanTierId = 'starter'

export function getTotalUsageBalanceMicros(
    balance:
        | {
              usageBalancePaygMicros?: number | null
              usageBalanceSubscriptionMicros?: number | null
          }
        | null
        | undefined,
): number {
    return (
        normalizeUsageMicros(balance?.usageBalancePaygMicros) +
        normalizeUsageMicros(balance?.usageBalanceSubscriptionMicros)
    )
}

export function hasSufficientUsageBalanceMicros(
    totalMicros: number | null | undefined,
    requiredMicros: number | null | undefined,
): boolean {
    const normalizedRequired = normalizeUsageMicros(requiredMicros)
    if (normalizedRequired === 0) {
        return true
    }

    return (
        normalizeUsageMicros(totalMicros) + USAGE_BALANCE_EPSILON_MICROS >=
        normalizedRequired
    )
}

export function subtractUsageBalanceMicros(
    balanceMicros: number | null | undefined,
    chargeMicros: number | null | undefined,
): number {
    const normalizedBalance = normalizeUsageMicros(balanceMicros)
    const normalizedCharge = normalizeUsageMicros(chargeMicros)

    if (normalizedCharge === 0) {
        return normalizedBalance
    }

    const remaining = normalizedBalance - normalizedCharge
    return remaining > USAGE_BALANCE_EPSILON_MICROS ? remaining : 0
}

export function resolveBillingPlanTierIdFromPlanId(
    planId?: BillingPlanId | null,
): BillingPlanTierId {
    if (!planId) {
        return DEFAULT_USAGE_BALANCE_TIER_ID
    }

    if (planId === 'lifetime') {
        return 'lifetime'
    }

    const normalizedPlanId = planId.startsWith('legacy-')
        ? planId.slice('legacy-'.length)
        : planId
    const tierId = normalizedPlanId.split('-')[0]

    return isBillingPlanTierId(tierId) ? tierId : DEFAULT_USAGE_BALANCE_TIER_ID
}

export function getPlanUsageEconomics(
    tierId?: BillingPlanTierId | null,
): PlanUsageEconomics {
    return PLAN_USAGE_ECONOMICS_BY_TIER[tierId ?? DEFAULT_USAGE_BALANCE_TIER_ID]
}

export function getPlanUsageEconomicsForPlanId(
    planId?: BillingPlanId | null,
): PlanUsageEconomics {
    return getPlanUsageEconomics(resolveBillingPlanTierIdFromPlanId(planId))
}

export function usageMicrosToUsd(micros: number): number {
    return normalizeUsageMicros(micros) / USAGE_MICROS_PER_USD
}

export function getUsageBalanceGrantMicros(amountUsd: number): number {
    return usdToUsageMicros(amountUsd)
}

// One credit is one US cent of usage balance.
export const USAGE_MICROS_PER_CREDIT = USAGE_MICROS_PER_USD / 100

export function creditsToUsageMicros(credits: number): number {
    if (!Number.isFinite(credits) || credits <= 0) {
        return 0
    }

    return Math.round(credits * USAGE_MICROS_PER_CREDIT)
}

// Balances can hold fractions of a credit (transcription is billed in
// blocks), so whole credits are rounded down for display.
export function usageMicrosToCredits(micros: number): number {
    return Math.floor(normalizeUsageMicros(micros) / USAGE_MICROS_PER_CREDIT)
}

export function formatCredits(micros: number): string {
    return usageMicrosToCredits(micros).toLocaleString('en-US')
}

// For prices, which can be a fraction of a credit: one decimal, not rounded down.
export function formatCreditsPrice(micros: number): string {
    return new Intl.NumberFormat('en-US', {
        maximumFractionDigits: 1,
    }).format(normalizeUsageMicros(micros) / USAGE_MICROS_PER_CREDIT)
}

export function formatCreditsCompact(micros: number): string {
    return new Intl.NumberFormat('en-US', {
        notation: 'compact',
        maximumFractionDigits: 1,
    }).format(usageMicrosToCredits(micros))
}

export function calculateRegularUsageChargeMicros(params: {
    listPriceMicros: number
    tierId?: BillingPlanTierId | null
}): number {
    const listPriceMicros = normalizeUsageMicros(params.listPriceMicros)
    if (listPriceMicros === 0) {
        return 0
    }

    return listPriceMicros
}

export function formatAiModelUsageMarkupMultiplier(
    markupMultiplier: number,
): string {
    const normalizedMultiplier =
        normalizeAiModelMarkupMultiplier(markupMultiplier)
    const formattedMultiplier = Number.isInteger(normalizedMultiplier)
        ? normalizedMultiplier
        : normalizedMultiplier.toFixed(1)

    return `${formattedMultiplier}x`
}

export function isAiModelSelectionAvailableForPlanId(
    _planId?: BillingPlanId | null,
): boolean {
    return true
}

export function formatUsageBalanceUsd(
    micros: number,
    options?: {
        minimumFractionDigits?: number
        maximumFractionDigits?: number
    },
): string {
    const formattedAmount = usageMicrosToUsd(micros).toLocaleString('en-US', {
        minimumFractionDigits: options?.minimumFractionDigits ?? 2,
        maximumFractionDigits: options?.maximumFractionDigits ?? 4,
    })

    return `$${formattedAmount}`
}

function isBillingPlanTierId(value: string): value is BillingPlanTierId {
    return Object.prototype.hasOwnProperty.call(
        PLAN_USAGE_ECONOMICS_BY_TIER,
        value,
    )
}

function normalizeAiModelMarkupMultiplier(value: number): number {
    return Number.isFinite(value) && value > 0 ? value : 1
}

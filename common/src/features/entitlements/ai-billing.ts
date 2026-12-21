import { USD_MICROS_PER_USD } from '@app/common/features/usage-pricing/types'

export { USD_MICROS_PER_USD } from '@app/common/features/usage-pricing/types'

export const MODEL_CREDIT_MARKUP_BASIS_POINTS = 1_500
export const MODEL_CREDIT_MARKUP_MULTIPLIER =
    1 + MODEL_CREDIT_MARKUP_BASIS_POINTS / 10_000

export const MODEL_CREDIT_TOP_UP_PRESETS_USD = [10, 25, 50, 100] as const

export type ModelCreditTopUpUsd =
    (typeof MODEL_CREDIT_TOP_UP_PRESETS_USD)[number]

export const MODEL_CREDIT_TOP_UP_PRESET_MICROS =
    MODEL_CREDIT_TOP_UP_PRESETS_USD.map(
        (amountUsd) => amountUsd * USD_MICROS_PER_USD,
    )

export type UsdMicros = number

export type AIModelFundingSource = 'prepaid' | 'byok'

// A custom model always runs on the user's own AI subscription or OpenRouter
// key, hosted and self-hosted. Memex never pays for it.
export type AIModelSelection =
    | {
          kind: 'auto'
      }
    | {
          kind: 'custom'
          modelId: string
          fundingSource: 'byok'
      }

// Model selections arrive as untrusted JSON. Anything this rejects must never
// reach dispatch: an unknown funding source cannot select a provider credential.
// Released clients still send 'prepaid'; it needs the user's own key as well.
export function parseAIModelSelection(value: unknown): AIModelSelection | null {
    if (!value || typeof value !== 'object') {
        return null
    }

    const selection = value as Record<string, unknown>
    if (selection.kind === 'auto') {
        return { kind: 'auto' }
    }

    const modelId =
        typeof selection.modelId === 'string' ? selection.modelId.trim() : ''
    if (
        selection.kind === 'custom' &&
        modelId &&
        (selection.fundingSource === 'prepaid' ||
            selection.fundingSource === 'byok')
    ) {
        return {
            kind: 'custom',
            modelId,
            fundingSource: 'byok',
        }
    }

    return null
}

export interface UserAiActionContext {
    userActionId: string
    userId: string
    modelSelection: AIModelSelection
}

export type AiBillingScope = 'user_action' | 'content_entity_processing'

export type AiActionAuthorizationStatus =
    | 'reserved'
    | 'charged'
    | 'released'
    | 'cost_capture_failed'

export interface ModelCreditBalance {
    availableMicros: UsdMicros
    reservedMicros: UsdMicros
    deficitMicros: UsdMicros
}

export interface AiActionUsageHistoryItem {
    userActionId: string
    modelMode: 'auto' | 'custom'
    modelId: string | null
    fundingSource: AIModelFundingSource | null
    status: AiActionAuthorizationStatus
    fixedChargeMicros: UsdMicros
    providerCostUsd: string
    modelCreditDebitMicros: UsdMicros
    createdAt: string
}

export interface ModelCreditFundingHistoryItem {
    fundingLotId: string
    amountMicros: UsdMicros
    remainingMicros: UsdMicros
    reversedMicros: UsdMicros
    status: 'available' | 'partially_reversed' | 'reversed'
    createdAt: string
}

export interface ModelCreditActivity {
    actions: AiActionUsageHistoryItem[]
    fundingLots: ModelCreditFundingHistoryItem[]
}

export interface OpenRouterCredentialStatus {
    configured: boolean
    valid: boolean
    keyHint: string | null
    validatedAt: string | null
    invalidatedAt: string | null
    errorMessage: string | null
}

export interface ModelCreditFundingResult {
    success: boolean
    reason: 'ok' | 'funding_conflict' | 'invalid_amount'
    fundingLotId: string | null
    amountMicros: UsdMicros
    availableMicrosGranted: UsdMicros
    balance: ModelCreditBalance
}

export interface ModelCreditReversalResult {
    success: boolean
    reason: 'ok' | 'funding_not_found' | 'invalid_amount'
    fundingLotId: string | null
    cumulativeReversedMicros: UsdMicros
    balance: ModelCreditBalance
}

export const AI_PROVIDER_GATEWAY_HEADERS = {
    serviceToken: 'x-agent-service-token',
    userId: 'x-memex-user-id',
    aiMode: 'x-memex-ai-mode',
    modelId: 'x-memex-model-id',
    fundingSource: 'x-memex-funding-source',
    billingScope: 'x-memex-billing-scope',
    processingJobId: 'x-memex-processing-job-id',
} as const

export const AI_PROVIDER_GATEWAY_ERROR_CODES = [
    'provider_key_missing',
    'provider_key_invalid',
] as const

export type AiProviderGatewayErrorCode =
    (typeof AI_PROVIDER_GATEWAY_ERROR_CODES)[number]

export function isAiProviderGatewayErrorCode(
    value: unknown,
): value is AiProviderGatewayErrorCode {
    return AI_PROVIDER_GATEWAY_ERROR_CODES.some((code) => code === value)
}

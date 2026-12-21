import { CONTENT_SAVE_USAGE_LIST_PRICE_MICROS_BY_CONTENT_TYPE } from '@app/common/features/entitlements/constants'
import {
    SAVE_INSUFFICIENT_CREDITS_ERROR,
    SAVE_INSUFFICIENT_CREDITS_ERROR_CODE,
    SaveInsufficientCreditsError,
} from '@app/common/features/entitlements/save-insufficient-credits-error'
import {
    type TranscriptionBillingOptions,
    getTranscriptionUsageMicrosForDurationSeconds,
} from '@app/common/features/transcription/billing'

export {
    SAVE_INSUFFICIENT_CREDITS_ERROR,
    SAVE_INSUFFICIENT_CREDITS_ERROR_CODE,
    SaveInsufficientCreditsError,
}
import type { BackendStorageModules } from '../../../storage/types'
import type { FunctionHandlerDeps } from '../../../functions/types'

export const ENTITLEMENTS_UNAVAILABLE_ERROR =
    'Could not verify your credits right now. Please retry in a moment or contact support if it keeps happening.'
export const ENTITLEMENTS_UNAVAILABLE_ERROR_CODE = 'ENTITLEMENTS_UNAVAILABLE'
export const PROCESSING_INSUFFICIENT_CREDITS_MESSAGE =
    'No-op: insufficient credits to start processing step'

export class EntitlementsUnavailableError extends Error {
    readonly errorCode = ENTITLEMENTS_UNAVAILABLE_ERROR_CODE

    constructor(message = ENTITLEMENTS_UNAVAILABLE_ERROR) {
        super(message)
        this.name = 'EntitlementsUnavailableError'
    }
}

export function getBaseSaveUsageListPriceMicros(contentType: string): number {
    return (
        CONTENT_SAVE_USAGE_LIST_PRICE_MICROS_BY_CONTENT_TYPE[
            contentType as keyof typeof CONTENT_SAVE_USAGE_LIST_PRICE_MICROS_BY_CONTENT_TYPE
        ] ?? 0
    )
}

export async function hasUsageBalanceToStartStep(
    storage: BackendStorageModules,
    userId: string,
    requiredUsageMicros: number,
): Promise<boolean> {
    void storage
    void userId
    void requiredUsageMicros
    return true
}

export function getTranscriptUsageMicrosForDurationSeconds(
    durationSeconds: number,
    options?: TranscriptionBillingOptions,
): number {
    return getTranscriptionUsageMicrosForDurationSeconds(
        durationSeconds,
        options,
    )
}

// Who pays for enrichment work on an entity: the owner of a private entity,
// otherwise the user whose request triggered the work. Shared content that
// is processed without an acting user is not billed to anyone.
export async function resolveBillingUserIdForEntity(params: {
    deps: Pick<FunctionHandlerDeps, 'userId'>
    rowUserId?: string | null
}): Promise<string | null> {
    return params.rowUserId?.trim() || params.deps.userId?.trim() || null
}

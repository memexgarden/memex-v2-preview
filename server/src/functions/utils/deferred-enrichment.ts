import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'

export type RecoverableEnrichContentError = {
    stage: string
    message: string
}

export type RecoverableEnrichContentOutput = EnrichContentOutput & {
    recoverableError?: RecoverableEnrichContentError
}

export type DeferredEnrichContentResult = {
    requiredResult: Promise<EnrichContentOutput> | EnrichContentOutput
    backgroundResult?: Promise<EnrichContentOutput> | EnrichContentOutput
}

export type EnrichContentResult =
    | EnrichContentOutput
    | DeferredEnrichContentResult

export function createDeferredEnrichContentResult(params: {
    requiredResult: Promise<EnrichContentOutput> | EnrichContentOutput
    backgroundResult?: Promise<EnrichContentOutput> | EnrichContentOutput
}): DeferredEnrichContentResult {
    return {
        requiredResult: params.requiredResult,
        backgroundResult: params.backgroundResult,
    }
}

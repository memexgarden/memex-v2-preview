import { type SaveContentItemInput } from './save-content-entity-shared'

export function assertReceiptModeCanRun(payload: SaveContentItemInput): void {
    if (payload.waitForRequiredMediaEnrichment === true) {
        throw new Error(
            'responseMode "receipt" cannot be combined with waitForRequiredMediaEnrichment',
        )
    }
    if (
        payload.waitForEnrichment === true ||
        payload.waitForIndexing === true ||
        ('waitForFetch' in payload && payload.waitForFetch === true)
    ) {
        throw new Error(
            'responseMode "receipt" cannot be combined with waitForFetch, waitForEnrichment, or waitForIndexing',
        )
    }
}

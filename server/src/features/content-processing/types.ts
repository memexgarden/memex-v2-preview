export type { ContentProcessingRequestRow } from './storage'

export type ContentProcessingRetryPayload<T> = T & {
    forceProcessing?: boolean
}

export class ContentProcessingPendingError extends Error {
    readonly code = 'CONTENT_PROCESSING_PENDING'
    readonly retryable = true

    constructor(
        message: string,
        readonly requestId: string,
        readonly currentStage: string,
        readonly retryAfterMs: number,
    ) {
        super(message)
        this.name = 'ContentProcessingPendingError'
    }
}

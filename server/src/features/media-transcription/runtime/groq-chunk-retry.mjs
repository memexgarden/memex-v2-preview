import { Duration, Effect, Result } from 'effect'

function tryPromise(tryFn) {
    return Effect.tryPromise({
        try: tryFn,
        catch: (error) => error,
    })
}

export function transcribeChunkBufferWithGroqRetryEffect({
    audioBuffer,
    backpressureStatuses,
    chunkIndex,
    contentType,
    createStageError,
    fileName,
    groqApiKey,
    includeWordTimestamps = false,
    isGroqNetworkConnectionLostError,
    isGroqUpstreamError,
    isRetryableOperationError,
    isTransientHttpStatus,
    logStage,
    maxAttempts,
    onBackpressure,
    onRetry = null,
    preserveSourceEncoding = false,
    requestId,
    resolveErrorStage,
    serializeErrorDetails,
    timeoutMs,
    transcribeChunkBufferWithGroq,
}) {
    return Effect.gen(function* () {
        let attempt = 0
        let lastError = null
        const rateLimitMaxAttempts = Math.max(maxAttempts, 5)

        while (attempt < rateLimitMaxAttempts) {
            const outcome = yield* Effect.result(
                tryPromise(() =>
                    transcribeChunkBufferWithGroq({
                        audioBuffer,
                        chunkIndex,
                        contentType,
                        fileName,
                        groqApiKey,
                        includeWordTimestamps,
                        preserveSourceEncoding,
                        requestId,
                        timeoutMs,
                    }),
                ),
            )
            if (Result.isSuccess(outcome)) {
                return outcome.success
            }

            const error = outcome.failure
            lastError = error
            const isUpstreamError = isGroqUpstreamError(error)
            const status = isUpstreamError ? error.status : null
            if (status != null && backpressureStatuses.has(status)) {
                onBackpressure()
            }

            const isRateLimited = status === 429
            const isTransientHttpError =
                isUpstreamError && isTransientHttpStatus(error.status)
            const isSpecificNetworkLoss =
                isGroqNetworkConnectionLostError(error)
            const attemptBudget = isRateLimited
                ? rateLimitMaxAttempts
                : maxAttempts
            const retryable = isRateLimited
                ? attempt + 1 < attemptBudget
                : isTransientHttpError || isSpecificNetworkLoss
                  ? attempt === 0 && maxAttempts > 1
                  : attempt + 1 < maxAttempts &&
                    isRetryableOperationError(error)
            const stage = resolveErrorStage(error)

            logStage(requestId, 'Groq chunk upload failed', {
                attempt: attempt + 1,
                chunkIndex,
                isTransientHttpError,
                isSpecificNetworkLoss,
                status,
                retryable,
                stage,
                message: error instanceof Error ? error.message : String(error),
                errorDetails: serializeErrorDetails(error),
            })

            attempt += 1
            if (!retryable || attempt >= attemptBudget) {
                break
            }

            onRetry?.({ attempt, chunkIndex, status })
            const jitterMs = Math.floor(Math.random() * 150)
            const backoffMs =
                isRateLimited && error.retryAfterMs != null
                    ? Math.min(15_000, Math.max(250, error.retryAfterMs)) +
                      jitterMs
                    : (isRateLimited ? 500 : 200) * 2 ** (attempt - 1) +
                      jitterMs
            yield* Effect.sleep(Duration.millis(Math.min(15_000, backoffMs)))
        }

        return yield* Effect.fail(
            createStageError(
                'groq-chunk-transcription-retry-exhausted',
                lastError ?? new Error('Groq chunk upload failed'),
                {
                    attempts: attempt,
                    chunkIndex,
                    contentType,
                    fileName,
                    retryBudget: maxAttempts,
                },
            ),
        )
    })
}

// Promise boundary for the legacy Promise-based callers in server.mjs.
export function transcribeChunkBufferWithGroqRetry(params) {
    return Effect.runPromise(transcribeChunkBufferWithGroqRetryEffect(params))
}

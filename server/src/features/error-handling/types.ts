export type BackendSentryCaptureOptions = {
    context: string
    extras?: Record<string, string | number | boolean | null | undefined>
    fingerprint?: string[]
    tags?: Record<string, string>
}

export interface BackendSentryServiceInterface {
    captureException(error: unknown, options: BackendSentryCaptureOptions): void
    captureExceptionAndFlush(
        error: unknown,
        options: BackendSentryCaptureOptions,
    ): Promise<boolean>
}

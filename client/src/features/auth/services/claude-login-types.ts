export interface ClaudeLoginStatus {
    status:
        | 'pending'
        | 'waiting_for_user'
        | 'completed'
        | 'failed'
        | 'expired'
        | 'cancelled'
    verificationUrl?: string
    codeSubmitted?: boolean
    error?: string
}

export interface ClaudeLoginServiceInterface {
    resume(capturedHash?: string): boolean
    start(): Promise<ClaudeLoginStatus>
    getStatus(): Promise<ClaudeLoginStatus>
    submitCode(code: string): Promise<ClaudeLoginStatus>
    complete(): Promise<void>
    cancel(): Promise<void>
    open(url: string): void
}

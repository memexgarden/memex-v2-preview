export interface GrokLoginStatus {
    status:
        | 'pending'
        | 'waiting_for_user'
        | 'completed'
        | 'failed'
        | 'expired'
        | 'cancelled'
    userCode?: string
    verificationUrl?: string
    error?: string
}

export interface GrokLoginServiceInterface {
    resume(capturedHash?: string): boolean
    start(): Promise<GrokLoginStatus>
    getStatus(): Promise<GrokLoginStatus>
    complete(): Promise<void>
    cancel(): Promise<void>
    copyAndOpen(code: string, url: string): Promise<void>
}

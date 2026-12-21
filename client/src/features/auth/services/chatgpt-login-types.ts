export interface ChatgptLoginStatus {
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

export interface ChatgptLoginServiceInterface {
    resume(capturedHash?: string): boolean
    start(): Promise<ChatgptLoginStatus>
    getStatus(): Promise<ChatgptLoginStatus>
    complete(): Promise<void>
    cancel(): Promise<void>
    copyAndOpen(code: string, url: string): Promise<void>
}

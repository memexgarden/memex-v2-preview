export interface LibraryInvalidationServiceInterface {
    createSession(): Promise<LibraryInvalidationSession>
}

export interface LibraryInvalidationSession {
    observe(callbacks: {
        onError(error: Error): void
        onEnd(): void
        onNotification(payload: string | undefined): void
    }): void
    connect(): Promise<unknown>
    listen(): Promise<unknown>
    query: <Row extends Record<string, unknown>>(
        sql: string,
    ) => Promise<{ rows: Row[] }>
    close(): Promise<void>
}

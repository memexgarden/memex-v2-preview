export const AUTH_OPERATION_TIMEOUT_MS = 10_000
export class AuthOperationTimeoutError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'AuthOperationTimeoutError'
    }
}
export async function withAuthTimeout<T>(
    operation: Promise<T>,
    description: string,
    timeoutMs: number = AUTH_OPERATION_TIMEOUT_MS,
): Promise<T> {
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            operation,
            new Promise<T>((_, reject) => {
                timeoutId = setTimeout(() => {
                    reject(
                        new AuthOperationTimeoutError(
                            `${description} timed out after ${timeoutMs}ms`,
                        ),
                    )
                }, timeoutMs)
            }),
        ])
    } finally {
        if (timeoutId != null) {
            clearTimeout(timeoutId)
        }
    }
}

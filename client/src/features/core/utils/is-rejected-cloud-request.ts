/** CloudFunctionsService keeps the failed HTTP response on the original error. */
export function isRejectedCloudRequest(error: unknown): boolean {
    const cause = error instanceof Error ? error.cause : error
    if (!cause || typeof cause !== 'object' || !('context' in cause)) {
        return false
    }
    const response = cause.context
    if (!(response instanceof Response)) return false
    const { status } = response
    return (
        status >= 400 && status < 500 && ![401, 408, 425, 429].includes(status)
    )
}

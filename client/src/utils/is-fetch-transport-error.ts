export function isFetchTransportError(error: unknown): boolean {
    if (error == null || typeof error !== 'object') {
        return false
    }

    const { name, message, code } = error as {
        name?: unknown
        message?: unknown
        code?: unknown
    }
    if (
        name === 'AbortError' ||
        (typeof code === 'string' && code.length > 0) ||
        typeof message !== 'string'
    ) {
        return false
    }

    return /^(?:(?:TypeError|NetworkError|FetchError):\s*)?(?:load failed|failed to fetch|network request failed|networkerror when attempting to fetch resource\.?)$/i.test(
        message.trim(),
    )
}

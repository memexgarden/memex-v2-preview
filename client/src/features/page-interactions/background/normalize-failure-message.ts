const MAX_FAILURE_MESSAGE_LENGTH = 500
const USELESS_FAILURE_MESSAGE_STRINGS = new Set([
    '[object Object]',
    '[object Response]',
    '[object Error]',
])

export function normalizeFailureMessage(
    error: unknown,
    fallback = 'Import failed',
): string {
    const normalizeStringMessage = (value: string): string => {
        const trimmed = value.trim()
        const shortened =
            trimmed.length > MAX_FAILURE_MESSAGE_LENGTH
                ? `${trimmed.slice(0, MAX_FAILURE_MESSAGE_LENGTH)}...`
                : trimmed

        if (
            shortened.length === 0 ||
            USELESS_FAILURE_MESSAGE_STRINGS.has(shortened) ||
            /^\[object [^\]]+\]$/.test(shortened)
        ) {
            return fallback
        }

        return shortened
    }

    if (typeof error === 'string') {
        return normalizeStringMessage(error)
    }

    if (error instanceof Error) {
        return normalizeStringMessage(error.message)
    }

    if (error && typeof error === 'object') {
        const candidateFields = [
            (error as { message?: unknown }).message,
            (error as { error?: unknown }).error,
            (error as { details?: unknown }).details,
            (error as { reason?: unknown }).reason,
        ]

        for (const candidate of candidateFields) {
            if (typeof candidate === 'string') {
                const normalizedCandidate = normalizeStringMessage(candidate)
                if (normalizedCandidate !== fallback) {
                    return normalizedCandidate
                }
            }
        }

        try {
            const serialized = JSON.stringify(error)
            if (
                typeof serialized === 'string' &&
                serialized !== '{}' &&
                serialized !== '[]' &&
                serialized !== 'null'
            ) {
                return normalizeStringMessage(serialized)
            }
        } catch {
            // Ignore serialization failures and fall back below.
        }
    }

    return fallback
}

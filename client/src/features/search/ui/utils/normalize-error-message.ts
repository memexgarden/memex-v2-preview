const MAX_ERROR_MESSAGE_LENGTH = 500
const USELESS_ERROR_STRINGS = new Set([
    '[object Object]',
    '[object Response]',
    '[object Error]',
    'Import failed',
    'Internal server error',
])

const trimErrorMessage = (value: string): string => {
    const trimmed = value.trim()
    return trimmed.length > MAX_ERROR_MESSAGE_LENGTH
        ? `${trimmed.slice(0, MAX_ERROR_MESSAGE_LENGTH)}...`
        : trimmed
}

const normalizeStringErrorMessage = (
    value: string,
    fallback: string,
): string => {
    const trimmed = trimErrorMessage(value)

    if (
        trimmed.length === 0 ||
        USELESS_ERROR_STRINGS.has(trimmed) ||
        /^\[object [^\]]+\]$/.test(trimmed)
    ) {
        return fallback
    }

    return trimmed
}

export function normalizeErrorMessage(
    value: unknown,
    fallback = 'Import failed',
): string {
    return normalizeErrorMessageInternal(value, fallback, new WeakSet<object>())
}

function normalizeErrorMessageInternal(
    value: unknown,
    fallback: string,
    seen: WeakSet<object>,
): string {
    if (typeof value === 'string') {
        return normalizeStringErrorMessage(value, fallback)
    }

    if (value && typeof value === 'object') {
        if (seen.has(value)) {
            return fallback
        }
        seen.add(value)
    }

    if (value instanceof Error) {
        const message = normalizeStringErrorMessage(value.message, fallback)
        if (message !== fallback) {
            return message
        }

        const cause = (value as Error & { cause?: unknown }).cause
        if (cause != null) {
            const causeMessage = normalizeErrorMessageInternal(
                cause,
                fallback,
                seen,
            )
            if (causeMessage !== fallback) {
                return causeMessage
            }
        }

        return message
    }

    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    ) {
        return String(value)
    }

    if (value && typeof value === 'object') {
        const candidateFields = [
            (value as { message?: unknown }).message,
            (value as { error?: unknown }).error,
            (value as { details?: unknown }).details,
            (value as { reason?: unknown }).reason,
        ]

        for (const candidate of candidateFields) {
            if (typeof candidate === 'string') {
                const normalizedCandidate = normalizeStringErrorMessage(
                    candidate,
                    fallback,
                )
                if (normalizedCandidate !== fallback) {
                    return normalizedCandidate
                }
            }
        }

        const cause = (value as { cause?: unknown }).cause
        if (cause != null) {
            const causeMessage = normalizeErrorMessageInternal(
                cause,
                fallback,
                seen,
            )
            if (causeMessage !== fallback) {
                return causeMessage
            }
        }

        try {
            const serialized = JSON.stringify(value)
            if (
                typeof serialized === 'string' &&
                serialized !== '{}' &&
                serialized !== '[]' &&
                serialized !== 'null'
            ) {
                return trimErrorMessage(serialized)
            }
        } catch {
            // Ignore serialization failures and fall back below.
        }
    }

    return fallback
}

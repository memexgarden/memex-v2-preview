function trimString(value: string): string | null {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

const GENERIC_ERROR_MESSAGES = new Set([
    '[object Object]',
    '[object Response]',
    '[object Error]',
    'Edge Function returned a non-2xx status code',
    'Import failed',
    'Internal Error.',
    'Internal server error',
])

function isUsefulErrorMessage(value: string | null): value is string {
    if (value == null || /^\[object [^\]]+\]$/.test(value)) {
        return false
    }
    const normalized = value
        .trim()
        .toLowerCase()
        .replace(/[.!]+$/g, '')
    if (
        normalized === 'internal error' ||
        normalized === 'internal server error'
    ) {
        return false
    }
    return !GENERIC_ERROR_MESSAGES.has(value)
}

function getObjectStringField(
    value: Record<string, unknown>,
    field: string,
): string | null {
    const candidate = value[field]
    return typeof candidate === 'string' ? trimString(candidate) : null
}

function getBestObjectStringField(
    value: Record<string, unknown>,
    fields: string[],
): { useful: string | null; fallback: string | null } {
    let fallback: string | null = null
    for (const field of fields) {
        const candidate = getObjectStringField(value, field)
        fallback ??= candidate
        if (isUsefulErrorMessage(candidate)) {
            return { useful: candidate, fallback }
        }
    }

    return { useful: null, fallback }
}

async function getResponseMessage(response: Response): Promise<string | null> {
    const contentType =
        response.headers.get('content-type')?.toLowerCase() ?? ''

    try {
        if (contentType.includes('application/json')) {
            const parsed = (await response.clone().json()) as Record<
                string,
                unknown
            >

            const bestCandidate = getBestObjectStringField(parsed, [
                'message',
                'error',
                'details',
                'msg',
            ])
            return bestCandidate.useful ?? bestCandidate.fallback
        }
    } catch {
        // Fall back to the raw response text below.
    }

    try {
        return trimString(await response.clone().text())
    } catch {
        return null
    }
}

function getStructuredObjectMessage(value: Record<string, unknown>): {
    useful: string | null
    fallback: string | null
} {
    const bestCandidate = getBestObjectStringField(value, [
        'message',
        'error',
        'details',
        'msg',
    ])
    if (bestCandidate.useful) {
        return bestCandidate
    }

    const codeMessage =
        typeof value.code === 'string' ? `Error code: ${value.code}` : null
    return {
        useful: codeMessage,
        fallback:
            bestCandidate.fallback ??
            codeMessage ??
            JSON.stringify(value, Object.getOwnPropertyNames(value)),
    }
}

async function getContextResponseMessage(
    value: Record<string, unknown>,
): Promise<string | null> {
    const response = value.context instanceof Response ? value.context : null
    if (!response) {
        return null
    }

    const responseMessage = await getResponseMessage(response)
    if (responseMessage) {
        return responseMessage
    }

    return `${response.status} ${response.statusText}`.trim()
}

export async function getErrorMessage(error: unknown): Promise<string> {
    return getErrorMessageInternal(error, new WeakSet<object>())
}

async function getErrorMessageInternal(
    error: unknown,
    seen: WeakSet<object>,
): Promise<string> {
    if (error && typeof error === 'object') {
        if (seen.has(error)) {
            return String(error)
        }
        seen.add(error)
    }

    if (error && typeof error === 'object') {
        const responseMessage = await getContextResponseMessage(
            error as Record<string, unknown>,
        )
        if (
            responseMessage &&
            isUsefulErrorMessage(trimString(responseMessage))
        ) {
            return responseMessage
        }
    }

    if (error instanceof Error) {
        const directMessage = trimString(error.message)
        if (isUsefulErrorMessage(directMessage)) {
            return directMessage
        }

        const cause = (error as Error & { cause?: unknown }).cause
        if (cause && (typeof cause !== 'object' || !seen.has(cause))) {
            const causeMessage = await getErrorMessageInternal(cause, seen)
            if (isUsefulErrorMessage(trimString(causeMessage))) {
                return causeMessage
            }
        }
    }

    if (error && typeof error === 'object') {
        const errorObject = error as Record<string, unknown>
        const responseMessage = await getContextResponseMessage(errorObject)
        if (responseMessage) {
            return responseMessage
        }

        const structuredMessage = getStructuredObjectMessage(errorObject)
        if (structuredMessage.useful) {
            return structuredMessage.useful
        }

        const cause = errorObject.cause
        if (cause && (typeof cause !== 'object' || !seen.has(cause))) {
            const causeMessage = await getErrorMessageInternal(cause, seen)
            if (isUsefulErrorMessage(trimString(causeMessage))) {
                return causeMessage
            }
        }

        return structuredMessage.fallback ?? String(error)
    }

    return String(error)
}

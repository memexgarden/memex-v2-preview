import { OpenRouterApiError } from '../types'

export type OpenRouterErrorPayload = {
    error?: {
        message?: unknown
        code?: unknown
    }
    message?: unknown
}

export function getOpenRouterErrorMessage(body: string): string {
    try {
        const parsed = JSON.parse(body) as OpenRouterErrorPayload
        const nestedMessage = parsed.error?.message
        if (
            typeof nestedMessage === 'string' &&
            nestedMessage.trim().length > 0
        ) {
            return nestedMessage.trim()
        }

        if (
            typeof parsed.message === 'string' &&
            parsed.message.trim().length > 0
        ) {
            return parsed.message.trim()
        }
    } catch {
        // Fall back to the raw response body below.
    }

    return body.trim()
}

export async function assertOpenRouterResponseOk(
    response: Response,
): Promise<void> {
    if (response.ok) return
    const body = await response.text()
    throw new OpenRouterApiError(
        getOpenRouterErrorMessage(body),
        response.status,
        body,
    )
}

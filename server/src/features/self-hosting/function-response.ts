export function jsonResponse(
    value: unknown,
    status: number,
    headers: Record<string, string> = {},
): Response {
    return new Response(JSON.stringify(value), {
        status,
        headers: {
            'Cache-Control': 'no-store',
            'Content-Type': 'application/json; charset=utf-8',
            ...headers,
        },
    })
}

export function withHeaders(
    response: Response,
    additionalHeaders: Record<string, string>,
): Response {
    if (Object.keys(additionalHeaders).length === 0) return response
    const headers = new Headers(response.headers)
    for (const [name, value] of Object.entries(additionalHeaders)) {
        if (!headers.has(name)) headers.set(name, value)
    }
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    })
}

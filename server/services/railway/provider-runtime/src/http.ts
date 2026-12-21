import type { IncomingMessage, ServerResponse } from 'node:http'

export async function readJsonBody<T>(request: IncomingMessage): Promise<T> {
    const chunks: Buffer[] = []
    for await (const chunk of request) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim()
    return (raw ? JSON.parse(raw) : {}) as T
}

export function writeJson(
    response: ServerResponse,
    status: number,
    value: unknown,
    headers: Record<string, string> = {},
): void {
    response.writeHead(status, {
        'Content-Type': 'application/json',
        ...headers,
    })
    response.end(`${JSON.stringify(value)}\n`)
}

export function encodeNdjson(value: unknown): string {
    return `${JSON.stringify(value)}\n`
}

export function getBearerToken(request: IncomingMessage): string {
    const [scheme, token] = (request.headers.authorization ?? '').split(
        /\s+/,
        2,
    )
    return scheme?.toLowerCase() === 'bearer' ? (token ?? '') : ''
}

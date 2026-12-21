import type { IncomingMessage } from 'node:http'

// Access-Control-Allow-Origin depends on the request, so handleRequest sets it
// on the response before any of these headers are written.
export function corsHeaders(): Record<string, string> {
    return {
        'Access-Control-Allow-Headers':
            'authorization, content-type, accept, x-provider-runtime-token, x-memex-user-id, x-memex-user-jwt',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    }
}

export function header(request: IncomingMessage, name: string): string {
    const value = request.headers[name.toLowerCase()]
    return Array.isArray(value) ? (value[0] ?? '') : (value ?? '')
}

export function wantsNdjson(request: IncomingMessage): boolean {
    return header(request, 'accept').includes('application/x-ndjson')
}

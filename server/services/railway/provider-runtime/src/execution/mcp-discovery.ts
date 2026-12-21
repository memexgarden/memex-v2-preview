import {
    listMemexRuntimeMcpTools,
    MEMEX_MCP_SERVER_INFO,
} from '@app/common/features/agent-actions/mcp-runtime-tools'

const SUPPORTED_PROTOCOL_VERSIONS = [
    '2025-11-25',
    '2025-06-18',
    '2025-03-26',
    '2024-11-05',
    '2024-10-07',
] as const
const LOCAL_METHODS = new Set([
    'initialize',
    'tools/list',
    'ping',
    'notifications/initialized',
])

type JsonRecord = Record<string, unknown>
type LocalMcpResponse = {
    status: number
    body?: JsonRecord | JsonRecord[]
}

function isRecord(value: unknown): value is JsonRecord {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

export function isSupportedMcpProtocolVersion(version: string): boolean {
    return SUPPORTED_PROTOCOL_VERSIONS.some(
        (supported) => supported === version,
    )
}

function getLocalMessageResponse(
    request: unknown,
    grantedScopes: readonly string[],
): LocalMcpResponse | undefined {
    if (
        !isRecord(request) ||
        typeof request.method !== 'string' ||
        !LOCAL_METHODS.has(request.method)
    ) {
        return undefined
    }
    const hasId =
        typeof request.id === 'string' || typeof request.id === 'number'
    const error = (code: number, message: string, status = 200) => ({
        status,
        body: {
            jsonrpc: '2.0',
            id: hasId ? request.id : null,
            error: { code, message },
        },
    })
    if (request.jsonrpc !== '2.0') {
        return error(-32600, 'Invalid Request', 400)
    }
    if (request.method === 'notifications/initialized') {
        return hasId
            ? error(-32600, 'Initialized must be a notification', 400)
            : { status: 202 }
    }
    if (!hasId) {
        return error(-32600, 'Request ID is required', 400)
    }
    const result = (value: JsonRecord): LocalMcpResponse => ({
        status: 200,
        body: { jsonrpc: '2.0', id: request.id, result: value },
    })
    if (request.method === 'initialize') {
        const params = request.params
        if (
            !isRecord(params) ||
            typeof params.protocolVersion !== 'string' ||
            !isRecord(params.capabilities) ||
            !isRecord(params.clientInfo) ||
            typeof params.clientInfo.name !== 'string' ||
            typeof params.clientInfo.version !== 'string'
        ) {
            return error(-32602, 'Invalid initialization parameters')
        }
        return result({
            protocolVersion: isSupportedMcpProtocolVersion(
                params.protocolVersion,
            )
                ? params.protocolVersion
                : SUPPORTED_PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: true } },
            serverInfo: MEMEX_MCP_SERVER_INFO,
        })
    }
    if (request.params != null && !isRecord(request.params)) {
        return error(-32602, 'Invalid request parameters')
    }
    return request.method === 'tools/list'
        ? result({ tools: listMemexRuntimeMcpTools({ grantedScopes }) })
        : result({})
}

export function getLocalMcpResponse(
    request: unknown,
    grantedScopes: readonly string[],
): LocalMcpResponse | undefined {
    if (!Array.isArray(request)) {
        return getLocalMessageResponse(request, grantedScopes)
    }
    if (request.length === 0) return undefined
    const responses = request.map((message) =>
        getLocalMessageResponse(message, grantedScopes),
    )
    if (responses.some((response) => response == null)) return undefined
    const bodies = responses.flatMap<JsonRecord>(
        (response) => response?.body ?? [],
    )
    return bodies.length > 0 ? { status: 200, body: bodies } : { status: 202 }
}

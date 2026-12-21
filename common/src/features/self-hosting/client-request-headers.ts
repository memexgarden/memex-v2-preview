import { getMemexVersionFormatIssue } from './version-format'

export const MEMEX_PROTOCOL_VERSION = 1

export const MEMEX_CLIENT_TYPES = [
    'extension',
    'web',
    'mobile',
    'obsidian',
] as const

export const MEMEX_CLIENT_HEADERS = {
    type: 'x-memex-client-type',
    version: 'x-memex-client-version',
    protocolMin: 'x-memex-protocol-min',
    protocolMax: 'x-memex-protocol-max',
    instanceId: 'x-memex-instance-id',
} as const

export type MemexClientRequestDescriptor = {
    clientType: (typeof MEMEX_CLIENT_TYPES)[number]
    clientVersion: string
    protocolMin: number
    protocolMax: number
    instanceId?: string
}

// The UUID format that zod's `.uuid()` accepts.
const UUID_PATTERN =
    /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i

const isPositiveInteger = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value > 0

function assertMemexClientRequestDescriptor(
    client: MemexClientRequestDescriptor,
): void {
    if (!MEMEX_CLIENT_TYPES.includes(client.clientType)) {
        throw new Error(
            `Invalid Memex client type: ${String(client.clientType)}`,
        )
    }
    const versionIssue =
        typeof client.clientVersion === 'string'
            ? getMemexVersionFormatIssue(client.clientVersion)
            : 'Version must be a string'
    if (versionIssue != null) {
        throw new Error(`Invalid Memex client version: ${versionIssue}`)
    }
    if (
        !isPositiveInteger(client.protocolMin) ||
        !isPositiveInteger(client.protocolMax)
    ) {
        throw new Error('Memex protocol versions must be positive integers')
    }
    if (client.protocolMin > client.protocolMax) {
        throw new Error('Maximum protocol version cannot precede the minimum')
    }
    if (
        client.instanceId !== undefined &&
        (typeof client.instanceId !== 'string' ||
            !UUID_PATTERN.test(client.instanceId))
    ) {
        throw new Error('Memex instance id must be a UUID')
    }
}

/**
 * The headers that tell a Memex server which client sends a request. Throws
 * for a descriptor that the server contract would reject.
 */
export function createMemexClientRequestHeaders(
    client: MemexClientRequestDescriptor,
): Record<string, string> {
    assertMemexClientRequestDescriptor(client)
    return {
        [MEMEX_CLIENT_HEADERS.type]: client.clientType,
        [MEMEX_CLIENT_HEADERS.version]: client.clientVersion,
        [MEMEX_CLIENT_HEADERS.protocolMin]: String(client.protocolMin),
        [MEMEX_CLIENT_HEADERS.protocolMax]: String(client.protocolMax),
        ...(client.instanceId
            ? { [MEMEX_CLIENT_HEADERS.instanceId]: client.instanceId }
            : {}),
    }
}

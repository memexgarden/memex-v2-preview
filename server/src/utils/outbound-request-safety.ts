import { getEnv } from './env'

const BLOCKED_HOSTNAMES = new Set([
    'localhost',
    '0.0.0.0',
    '127.0.0.1',
    '::1',
    '[::1]',
    '10.0.2.2',
    'host.docker.internal',
    'metadata.google.internal',
    'kubernetes.default.svc',
    'kubernetes.default.svc.cluster.local',
])

const ALLOWED_PORTS = new Set(['', '80', '443'])

// Comma-separated `host` or `host:port` entries the operator explicitly trusts,
// for local development and self-hosted installs. Only ever read from the
// server environment, never from a request.
const PRIVATE_HOSTS_ENV = 'MEMEX_OUTBOUND_PRIVATE_HOSTS'

export class OutboundRequestBlockedError extends Error {
    constructor() {
        super('Blocked outbound destination')
        this.name = 'OutboundRequestBlockedError'
    }
}

export class OutboundResponseTooLargeError extends Error {
    constructor() {
        super('Outbound response exceeded size limit')
        this.name = 'OutboundResponseTooLargeError'
    }
}

export type OutboundRequestOptions = {
    allowedProtocols?: readonly ('http:' | 'https:')[]
    /** Refuse hosts listed in MEMEX_OUTBOUND_PRIVATE_HOSTS for this request. */
    ignoreConfiguredPrivateHosts?: boolean
    method?: 'GET' | 'HEAD'
    maxRedirects?: number
    maxResponseBytes?: number
    /** Total budget covering DNS, redirects and the response body. Null disables this budget. */
    timeoutMs?: number | null
    /** Budget until response headers arrive. Defaults to `timeoutMs`. */
    headersTimeoutMs?: number
    headers?: HeadersInit
    signal?: AbortSignal
}

export type SafeOutboundResponse = {
    url: URL
    status: number
    headers: Headers
    body: string
}

export type SafeOutboundBytesResponse = Omit<SafeOutboundResponse, 'body'> & {
    bytes: Uint8Array
}

export type SafeOutboundDestination = {
    url: URL
    /** Empty when the host is operator-configured and was not resolved here. */
    addresses: string[]
}

function isIpv4Address(value: string): boolean {
    const parts = value.split('.')
    return (
        parts.length === 4 &&
        parts.every((part) => {
            if (!/^\d{1,3}$/.test(part)) return false
            const parsed = Number.parseInt(part, 10)
            return parsed >= 0 && parsed <= 255
        })
    )
}

function isBlockedIpv4Address(value: string): boolean {
    if (!isIpv4Address(value)) return false

    const [a, b, c] = value.split('.').map((part) => Number.parseInt(part, 10))
    return (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        a >= 224 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 0 && (c === 0 || c === 2)) ||
        (a === 192 && b === 88 && c === 99) ||
        (a === 192 && b === 168) ||
        (a === 198 && (b === 18 || b === 19)) ||
        (a === 198 && b === 51 && c === 100) ||
        (a === 203 && b === 0 && c === 113)
    )
}

function parseIpv6Address(value: string): Uint8Array | null {
    let text = value
    const lastColon = text.lastIndexOf(':')
    if (text.includes('.')) {
        const dotted = text.slice(lastColon + 1)
        if (!isIpv4Address(dotted)) return null
        const [a, b, c, d] = dotted
            .split('.')
            .map((part) => Number.parseInt(part, 10))
        text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
    }

    const halves = text.split('::')
    if (halves.length > 2) return null
    const parseGroups = (part: string): number[] | null => {
        if (!part) return []
        const groups = part.split(':')
        if (groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return null
        return groups.map((group) => Number.parseInt(group, 16))
    }
    const head = parseGroups(halves[0])
    const tail = parseGroups(halves[1] ?? '')
    if (!head || !tail) return null

    const missing = 8 - head.length - tail.length
    if (halves.length === 1 ? missing !== 0 : missing < 1) return null
    const groups = [
        ...head,
        ...Array.from<number>({ length: missing }).fill(0),
        ...tail,
    ]

    const bytes = new Uint8Array(16)
    groups.forEach((group, index) => {
        bytes[index * 2] = group >> 8
        bytes[index * 2 + 1] = group & 0xff
    })
    return bytes
}

// Same ranges as the self-hosted viewer proxy's address table. Written as bytes
// because `node:net` BlockList availability on Supabase Edge is not established.
const BLOCKED_IPV6_NETWORKS: readonly [string, number][] = [
    ['::', 96],
    ['::ffff:0:0', 96],
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001::', 23],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    ['fec0::', 10],
    ['ff00::', 8],
]

function isInIpv6Network(
    address: Uint8Array,
    network: string,
    prefixLength: number,
): boolean {
    const networkBytes = parseIpv6Address(network)
    if (!networkBytes) return false
    const wholeBytes = Math.floor(prefixLength / 8)
    for (let index = 0; index < wholeBytes; index += 1) {
        if (address[index] !== networkBytes[index]) return false
    }
    const remainingBits = prefixLength % 8
    if (remainingBits === 0) return true
    const mask = (0xff << (8 - remainingBits)) & 0xff
    return (address[wholeBytes] & mask) === (networkBytes[wholeBytes] & mask)
}

function isBlockedIpv6Address(value: string): boolean {
    if (!value.includes(':')) return false

    const address = parseIpv6Address(
        value.toLowerCase().replace(/^\[|\]$/g, ''),
    )
    return (
        !address ||
        BLOCKED_IPV6_NETWORKS.some(([network, prefixLength]) =>
            isInIpv6Network(address, network, prefixLength),
        )
    )
}

function isIpAddress(value: string): boolean {
    return isIpv4Address(value) || value.includes(':')
}

function normalizeHostname(value: string): string {
    return value.toLowerCase().trim().replace(/\.$/, '')
}

function assertPublicAddress(address: string): void {
    if (
        (!isIpv4Address(address) && !address.includes(':')) ||
        isBlockedIpv4Address(address) ||
        isBlockedIpv6Address(address)
    ) {
        throw new OutboundRequestBlockedError()
    }
}

async function resolvePublicAddresses(
    hostname: string,
    resolveHostname: (hostname: string) => Promise<string[]>,
): Promise<string[]> {
    const normalized = normalizeHostname(hostname)
    if (
        !normalized ||
        BLOCKED_HOSTNAMES.has(normalized) ||
        normalized.endsWith('.local') ||
        normalized.endsWith('.internal') ||
        normalized.endsWith('.localhost')
    ) {
        throw new OutboundRequestBlockedError()
    }

    if (isIpAddress(normalized)) {
        assertPublicAddress(normalized)
        return [normalized.replace(/^\[|\]$/g, '')]
    }

    const addresses = await resolveHostname(normalized).catch(() => {
        throw new OutboundRequestBlockedError()
    })
    if (addresses.length === 0) {
        throw new OutboundRequestBlockedError()
    }

    addresses.forEach(assertPublicAddress)
    return addresses
}

function isConfiguredPrivateHost(url: URL): boolean {
    const configuredHosts = getEnv(PRIVATE_HOSTS_ENV)
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean)
    return (
        configuredHosts.includes(url.hostname.toLowerCase()) ||
        configuredHosts.includes(url.host.toLowerCase())
    )
}

export async function resolveOutboundDestination(
    rawUrl: string | URL,
    options: Pick<
        OutboundRequestOptions,
        'allowedProtocols' | 'ignoreConfiguredPrivateHosts'
    > = {},
    resolveHostname: (hostname: string) => Promise<string[]>,
): Promise<SafeOutboundDestination> {
    let url: URL
    try {
        url = new URL(rawUrl.toString())
    } catch {
        throw new OutboundRequestBlockedError()
    }
    const allowedProtocols = options.allowedProtocols ?? ['https:']

    if (
        !allowedProtocols.includes(url.protocol as 'http:' | 'https:') ||
        url.username ||
        url.password ||
        !url.hostname
    ) {
        throw new OutboundRequestBlockedError()
    }

    if (!options.ignoreConfiguredPrivateHosts && isConfiguredPrivateHost(url)) {
        return { url, addresses: [] }
    }

    if (!ALLOWED_PORTS.has(url.port)) {
        throw new OutboundRequestBlockedError()
    }

    return {
        url,
        addresses: await resolvePublicAddresses(url.hostname, resolveHostname),
    }
}

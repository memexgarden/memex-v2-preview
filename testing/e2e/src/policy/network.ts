import dns from 'node:dns/promises'
import net from 'node:net'

export interface DestinationPolicy {
    allowedOrigins: readonly string[]
    allowPrivateAddresses: boolean
}

export async function assertAllowedDestination(
    rawUrl: string,
    policy: DestinationPolicy,
): Promise<URL> {
    const url = new URL(rawUrl)
    if (!['https:', 'http:', 'ws:', 'wss:'].includes(url.protocol)) {
        throw new Error(`Unsupported destination scheme: ${url.protocol}`)
    }
    if (url.username || url.password) {
        throw new Error('Destination credentials in URLs are not allowed')
    }
    if (!policy.allowedOrigins.includes(url.origin)) {
        throw new Error(`Destination origin is not allowlisted: ${url.origin}`)
    }

    const addresses = net.isIP(url.hostname)
        ? [{ address: url.hostname }]
        : await dns.lookup(url.hostname, { all: true })
    if (
        !policy.allowPrivateAddresses &&
        addresses.some(({ address }) => isPrivateOrMetadataAddress(address))
    ) {
        throw new Error(
            `Destination resolves to a private or metadata address: ${url.hostname}`,
        )
    }
    return url
}

function isPrivateOrMetadataAddress(address: string): boolean {
    if (address === '::1' || address === '0:0:0:0:0:0:0:1') {
        return true
    }
    if (
        address.startsWith('fe80:') ||
        address.startsWith('fc') ||
        address.startsWith('fd')
    ) {
        return true
    }
    const parts = address.split('.').map(Number)
    if (parts.length !== 4 || parts.some(Number.isNaN)) {
        return false
    }
    const [first, second] = parts
    return (
        first === 10 ||
        first === 127 ||
        (first === 169 && second === 254) ||
        (first === 172 && second >= 16 && second <= 31) ||
        (first === 192 && second === 168)
    )
}

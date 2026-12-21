import {
    MEMEX_DISCOVERY_SCHEMA_VERSION,
    memexInstanceDiscoverySchema,
} from './contracts'
import { resolveMemexPublicEndpoints } from './endpoints'

const DISCOVERY_TIMEOUT_MS = 15_000

export async function discoverMemexInstance(publicOrigin: string) {
    const endpoints = resolveMemexPublicEndpoints(publicOrigin)
    const url = new URL(endpoints.discoveryUrl)
    url.searchParams.set(
        'schemaVersion',
        String(MEMEX_DISCOVERY_SCHEMA_VERSION),
    )
    if (
        url.protocol !== 'https:' &&
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    ) {
        throw new Error('Self-hosted instances must use HTTPS')
    }
    const abort = new AbortController()
    const timeout = setTimeout(() => abort.abort(), DISCOVERY_TIMEOUT_MS)
    let discoveryBody: unknown
    try {
        const response = await fetch(url.href, {
            headers: { Accept: 'application/json' },
            cache: 'no-store',
            redirect: 'error',
            signal: abort.signal,
        })
        if (!response.ok) {
            throw new Error(
                `Instance discovery failed with HTTP ${response.status}`,
            )
        }
        discoveryBody = await response.json()
    } catch (error) {
        if (abort.signal.aborted) {
            throw new Error(
                `${url.host} did not answer within ${DISCOVERY_TIMEOUT_MS / 1000} seconds`,
            )
        }
        const message =
            error instanceof Error ? error.message.toLowerCase() : ''
        if (
            error instanceof TypeError ||
            message.includes('failed to fetch') ||
            message.includes('load failed') ||
            message.includes('networkerror') ||
            message.includes('network request failed')
        ) {
            throw new Error(
                `Could not reach ${url.host}. Check the server address and your internet connection, then try again.`,
            )
        }
        throw error
    } finally {
        clearTimeout(timeout)
    }
    const discovery = memexInstanceDiscoverySchema.parse(discoveryBody)
    if (discovery.publicOrigin !== endpoints.publicOrigin) {
        throw new Error(
            `Instance advertises ${discovery.publicOrigin}, not ${endpoints.publicOrigin}`,
        )
    }
    const realtime = new URL(discovery.realtimeUrl)
    if (
        discovery.permissionOrigins.some(
            (pattern) => pattern !== `${url.origin}/*`,
        ) ||
        new URL(discovery.compatibilityUrl).origin !== url.origin ||
        realtime.host !== url.host ||
        realtime.protocol !== (url.protocol === 'https:' ? 'wss:' : 'ws:')
    ) {
        throw new Error(
            'The instance must serve all Memex endpoints on its public origin',
        )
    }
    return discovery
}

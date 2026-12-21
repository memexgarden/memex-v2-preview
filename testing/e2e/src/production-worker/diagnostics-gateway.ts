import type {
    DiagnosticCapabilities,
    DiagnosticQuery,
} from '../production-diagnostics/contracts.js'

export interface DiagnosticsGatewayClientConfig {
    url: URL
    token: string
}

export async function readDiagnosticCapabilities(
    config: DiagnosticsGatewayClientConfig,
): Promise<DiagnosticCapabilities> {
    return request(config, '/v1/capabilities', { method: 'GET' })
}

export async function queryProductionDiagnostics(
    config: DiagnosticsGatewayClientConfig,
    query: DiagnosticQuery,
): Promise<unknown> {
    return request(config, '/v1/query', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(query),
    })
}

export function optionalDiagnosticsGateway(
    environment: NodeJS.ProcessEnv,
): DiagnosticsGatewayClientConfig | undefined {
    const urlValue = environment.UI_REPAIR_DIAGNOSTICS_GATEWAY_URL
    const token = environment.UI_REPAIR_DIAGNOSTICS_GATEWAY_TOKEN
    if (!urlValue && !token) return undefined
    if (!urlValue || !token)
        throw new Error(
            'Production diagnostics gateway URL and token must be configured together',
        )
    if (token.length < 32)
        throw new Error('Production diagnostics gateway token is too short')
    const url = new URL(urlValue)
    if (!isPrivateGatewayUrl(url))
        throw new Error(
            'Production diagnostics gateway must use loopback or Railway private networking',
        )
    url.pathname = url.pathname.replace(/\/$/, '')
    url.search = ''
    url.hash = ''
    return { url, token }
}

export function isPrivateGatewayUrl(url: URL): boolean {
    const loopback = ['localhost', '127.0.0.1', '::1'].includes(url.hostname)
    return (
        (loopback && url.protocol === 'http:') ||
        (url.hostname.endsWith('.railway.internal') && url.protocol === 'http:')
    )
}

async function request<T>(
    config: DiagnosticsGatewayClientConfig,
    path: string,
    init: RequestInit,
): Promise<T> {
    const requestUrl = new URL(config.url)
    requestUrl.pathname = `${requestUrl.pathname.replace(/\/$/, '')}${path}`
    const response = await fetch(requestUrl, {
        ...init,
        headers: {
            ...Object.fromEntries(new Headers(init.headers).entries()),
            authorization: `Bearer ${config.token}`,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
    })
    const text = await response.text()
    if (!response.ok)
        throw new Error(
            `Production diagnostics gateway returned ${response.status}: ${text.slice(0, 1_000)}`,
        )
    if (text.length > 262_144)
        throw new Error('Production diagnostics gateway response is too large')
    return JSON.parse(text) as T
}

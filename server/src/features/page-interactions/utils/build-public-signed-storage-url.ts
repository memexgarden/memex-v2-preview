import type { FunctionHandlerDeps } from '../../../functions/types'

const LOCAL_PUBLIC_API_URL = 'http://127.0.0.1:54321'
const LOCAL_HOSTNAMES = [
    '127.0.0.1',
    'localhost',
    '0.0.0.0',
    '10.0.2.2',
    'host.docker.internal',
]
const LOCAL_API_PORT = '54321'

function isPublicStorageOrigin(url: URL): boolean {
    const normalizedHostname = url.hostname.toLowerCase()
    if (LOCAL_HOSTNAMES.includes(normalizedHostname)) {
        return url.port === LOCAL_API_PORT
    }
    return true
}

function tryParseUrl(url: string | null | undefined): URL | null {
    if (!url) {
        return null
    }
    try {
        return new URL(url)
    } catch {
        return null
    }
}

function resolvePublicApiOrigin(params: {
    deps: FunctionHandlerDeps
    signedUrl: string
}): string {
    const config =
        params.deps.pageInteractionsRuntimeWorkflow.signedStorageUrlConfig
    const instanceOrigin = config.instanceOrigin
    if (instanceOrigin) return new URL(instanceOrigin).origin
    const requestUrl = tryParseUrl(params.deps.request?.url)
    if (requestUrl && isPublicStorageOrigin(requestUrl)) {
        return requestUrl.origin
    }

    const configuredPublicUrl = tryParseUrl(config.configuredPublicUrl)
    if (configuredPublicUrl && isPublicStorageOrigin(configuredPublicUrl)) {
        return configuredPublicUrl.origin
    }

    const apiUrl = tryParseUrl(params.deps.getApiUrl())
    if (apiUrl && isPublicStorageOrigin(apiUrl)) {
        return apiUrl.origin
    }

    const signedUrl = tryParseUrl(params.signedUrl)
    if (signedUrl && isPublicStorageOrigin(signedUrl)) {
        return signedUrl.origin
    }

    return LOCAL_PUBLIC_API_URL
}

export function buildPublicSignedStorageUrl(params: {
    deps: FunctionHandlerDeps
    signedUrl: string
}): string | null {
    const parsedSignedUrl = tryParseUrl(params.signedUrl)
    if (!parsedSignedUrl) {
        return null
    }

    const publicOrigin = resolvePublicApiOrigin({
        deps: params.deps,
        signedUrl: params.signedUrl,
    })
    return `${publicOrigin}${parsedSignedUrl.pathname}${parsedSignedUrl.search}`
}

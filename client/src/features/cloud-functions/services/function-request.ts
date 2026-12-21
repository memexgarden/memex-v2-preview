import type { CloudFunctionRequestHeaders } from '@app/common/features/cloud-functions/services/types'
import { MEMEX_API_KEY_HEADER } from '@app/common/features/self-hosting/endpoints'

const normalizeFunctionsBaseUrl = (url: string): string => {
    const normalized = url.replace(/\/$/, '')
    return normalized.endsWith('/api/v1/functions')
        ? normalized
        : `${normalized}/api/v1/functions`
}

export function getCloudFunctionUrl(
    functionsUrl: string,
    functionName: string,
): string {
    return `${normalizeFunctionsBaseUrl(functionsUrl)}/${functionName}`
}

export function filterFunctionRequestHeaders(
    headers: CloudFunctionRequestHeaders | undefined,
): CloudFunctionRequestHeaders {
    if (!headers) {
        return {}
    }

    return Object.fromEntries(
        Object.entries(headers).filter(
            ([key, value]) =>
                typeof key === 'string' &&
                key.length > 0 &&
                typeof value === 'string' &&
                value.length > 0,
        ),
    )
}

export function buildStreamFunctionRequestHeaders(params: {
    functionRequestHeaders: CloudFunctionRequestHeaders
    anonKey: string
    accessToken?: string
    omitApiKey: boolean
}): Record<string, string> {
    return {
        'Content-Type': 'application/json',
        ...params.functionRequestHeaders,
        ...(!params.omitApiKey
            ? { [MEMEX_API_KEY_HEADER]: params.anonKey }
            : {}),
        ...(params.accessToken
            ? { Authorization: `Bearer ${params.accessToken}` }
            : {}),
    }
}

/**
 * The URL that the data client sends `rpc(functionName)` to: it resolves
 * `api/v1/rest` against the Memex URL with a trailing slash.
 */
export function getPostgrestRpcUrl(
    apiUrl: string,
    functionName: string,
): string {
    const trimmedUrl = apiUrl.trim()
    const baseUrl = new URL(
        trimmedUrl.endsWith('/') ? trimmedUrl : `${trimmedUrl}/`,
    )
    return new URL(
        `${new URL('api/v1/rest', baseUrl).href}/rpc/${functionName}`,
    ).href
}

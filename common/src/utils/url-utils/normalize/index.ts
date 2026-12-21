import { rawNormalizeUrl } from './utils'

function parseUrl(url: string): URL {
    return new URL(url)
}

import { defaultNormalizationOpts } from './defaults'
import { NormalizationOptions } from './types'
import queryParamRules from './query-string-normalization-rules'

export * from './utils'
export const PROTOCOL_PATTERN = /^\w+:\/\//

/**
 * Applies hostname-specific rules that keep or remove the listed query parameters.
 */
function applyQueryParamsRules(url: string): string {
    let parsedUrl: URL
    try {
        parsedUrl = parseUrl(url)
    } catch {
        return url
    }
    const rulesObj = queryParamRules.get(parsedUrl.hostname!)

    if (!rulesObj) {
        return url
    }

    const rulesSet = new Set(rulesObj.rules)
    const rulesType = rulesObj.type

    const searchParams = parsedUrl.searchParams
    const paramsToProcess = [...searchParams.keys()]

    for (const param of paramsToProcess) {
        const shouldDelete =
            rulesType === 'keep' ? !rulesSet.has(param) : rulesSet.has(param)

        if (shouldDelete) {
            searchParams.delete(param)
        }
    }

    return parsedUrl.toString()
}

export function normalizeUrl(
    url: string,
    customOpts: NormalizationOptions = {},
): string {
    let normalized

    const options = {
        defaultProtocol: customOpts.defaultProtocol ?? 'https:',
        normalizeProtocol: true,
        forceHttp: false,
        forceHttps: false,
        stripAuthentication: true,
        stripHash: true,
        stripWWW: true,
        stripProtocol: true,
        removeQueryParameters: [/^utm_\w+/i],
        removeAllQueryParameters: false,
        removeTrailingSlash: true,
        sortQueryParameters: true,
        ...customOpts,
    }

    try {
        normalized = rawNormalizeUrl(url, {
            ...defaultNormalizationOpts,
            ...options,
        } as NormalizationOptions)
    } catch (err) {
        if (!(options?.suppressParseError ?? true)) {
            throw err
        }
        normalized = url
    }

    if (!options.skipQueryRules) {
        normalized = applyQueryParamsRules(normalized)
    }

    // Remove the protocol; we don't need/want it for IDs
    return options.stripProtocol
        ? normalized.replace(PROTOCOL_PATTERN, '')
        : normalized
}

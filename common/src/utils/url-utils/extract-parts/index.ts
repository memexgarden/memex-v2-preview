import { normalizeUrl } from '../normalize'
import { URLParts } from './types'

export class UrlParseError extends Error {}

export function extractUrlParts(
    url: string,
    options?: {
        suppressParseErrors: boolean
    },
): URLParts {
    const dontSupressErrors = !(options?.suppressParseErrors ?? true)

    // NOTE: Before making suppressError configurable, it already suppressed errors, so
    // if we want to make false the default, we should find out what effects it has in
    // code relying on this behavios

    let normalized: string
    try {
        normalized = normalizeUrl(url, {
            stripProtocol: false,
            suppressParseError: options?.suppressParseErrors,
        })
    } catch (error) {
        if (dontSupressErrors) {
            throw error
        }
        normalized = url
    }

    try {
        const parsed = new URL(normalized)
        return {
            hostname: parsed.hostname,
            pathname: parsed.pathname,
            domain: extractRootDomain(parsed.hostname),
        }
    } catch (error) {
        if (dontSupressErrors) {
            throw error
        }

        console.error(`cannot parse URL: ${normalized}`)
        return {
            hostname: normalized,
            pathname: normalized,
            domain: normalized,
        }
    }
}

/**
 * Derived from answer in: https://stackoverflow.com/a/23945027
 */
export function extractRootDomain(hostname: string): string {
    const splitArr = hostname.split('.')
    const len = splitArr.length

    if (len > 2) {
        hostname = `${splitArr[len - 2]}.${splitArr[len - 1]}`

        // Check to see if it's using a ccTLD (i.e. ".me.uk")
        if (
            splitArr[len - 1].length === 2 &&
            [2, 3].includes(splitArr[len - 2].length)
        ) {
            hostname = `${splitArr[len - 3]}.${hostname}`
        }
    }

    return hostname
}

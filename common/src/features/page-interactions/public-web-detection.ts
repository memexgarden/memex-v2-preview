import { normalizeUrl } from '@app/common/utils/url-utils/normalize'

export type PublicWebScope =
    | 'shared-public-web'
    | 'public-web-candidate'
    | 'user-scoped-web'

export type PublicWebDetectionEvidence =
    | { type: 'robots-meta'; value: string }
    | { type: 'open-graph-meta'; property: string; value?: string }
    | { type: 'public-fetch-success'; url: string }
    | {
          type: 'public-fetch-failed'
          reason: string
          reasonCode?: string
          proseContainment?: number
          fullContainment?: number
      }
    // A self-hosted save keeps the browser copy without fetching the page.
    | { type: 'self-hosted-browser-copy' }
    // No longer emitted; kept for rows saved before the content comparison.
    | { type: 'public-fetch-materially-less-content'; reason: string }
    | { type: 'x-robots-tag'; value: string }
    | { type: 'canonical'; value: string }
    | { type: 'feed'; value: string }

export interface PublicWebDetectionResult {
    scope: PublicWebScope
    evidence: PublicWebDetectionEvidence[]
}

export const PUBLIC_WEB_FEED_PATHS = [
    '/feed',
    '/feed/',
    '/rss',
    '/rss.xml',
    '/index.xml',
    '/atom.xml',
    '/blog/feed/',
] as const

type RobotsDecision = {
    scope: PublicWebScope
    evidence: PublicWebDetectionEvidence
}

function extractAttribute(tag: string, attrName: string): string | undefined {
    const pattern = new RegExp(`${attrName}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i')
    const match = tag.match(pattern)
    return match?.[2]?.trim() || undefined
}

function parseRobotsTokens(value: string): Set<string> {
    return new Set(
        value
            .toLowerCase()
            .split(/[,\s]+/)
            .map((token) => token.trim())
            .filter(Boolean),
    )
}

function classifyRobotsValue(
    value: string,
    evidence: PublicWebDetectionEvidence,
): RobotsDecision | null {
    const tokens = parseRobotsTokens(value)
    if (tokens.size === 0) {
        return null
    }

    if (tokens.has('noindex') && tokens.has('nofollow')) {
        return { scope: 'user-scoped-web', evidence }
    }

    if (tokens.has('noindex') && !tokens.has('follow')) {
        return { scope: 'user-scoped-web', evidence }
    }

    if (
        tokens.has('index') ||
        tokens.has('follow') ||
        tokens.has('all') ||
        tokens.has('noindex')
    ) {
        return { scope: 'shared-public-web', evidence }
    }

    return null
}

export function extractRobotsMetaContent(html: string): string[] {
    const metaTags = html.match(/<meta\b[^>]*>/gi) ?? []
    return metaTags.flatMap((tag) => {
        const name = extractAttribute(tag, 'name')?.toLowerCase()
        if (name !== 'robots') {
            return []
        }

        const content = extractAttribute(tag, 'content')
        return content ? [content] : []
    })
}

export function extractOpenGraphMetaContent(
    html: string,
): { property: string; value?: string }[] {
    const metaTags = html.match(/<meta\b[^>]*>/gi) ?? []
    return metaTags.flatMap((tag) => {
        const property = extractAttribute(tag, 'property')?.toLowerCase()
        if (!property?.startsWith('og:')) {
            return []
        }

        return [
            {
                property,
                value: extractAttribute(tag, 'content'),
            },
        ]
    })
}

export function extractCanonicalHref(html: string): string | undefined {
    const linkTags = html.match(/<link\b[^>]*>/gi) ?? []
    for (const tag of linkTags) {
        const rel = extractAttribute(tag, 'rel')
        if (
            !rel
                ?.toLowerCase()
                .split(/\s+/)
                .some((item) => item === 'canonical')
        ) {
            continue
        }

        const href = extractAttribute(tag, 'href')
        if (href) {
            return href
        }
    }

    return undefined
}

function normalizeComparableUrl(url: string): string | null {
    try {
        return normalizeUrl(url, {
            stripHash: true,
            stripProtocol: true,
            stripWWW: true,
            removeTrailingSlash: true,
            suppressParseError: false,
        }).toLowerCase()
    } catch {
        return null
    }
}

export function isSelfReferencingCanonical(params: {
    pageUrl: string
    canonicalUrl?: string
}): boolean {
    if (!params.canonicalUrl) {
        return false
    }

    let resolvedCanonicalUrl = params.canonicalUrl
    try {
        resolvedCanonicalUrl = new URL(
            params.canonicalUrl,
            params.pageUrl,
        ).toString()
    } catch {
        return false
    }

    const normalizedPageUrl = normalizeComparableUrl(params.pageUrl)
    const normalizedCanonicalUrl = normalizeComparableUrl(resolvedCanonicalUrl)
    return (
        normalizedPageUrl != null &&
        normalizedCanonicalUrl != null &&
        normalizedPageUrl === normalizedCanonicalUrl
    )
}

export function isRssOrAtomFeedXml(xml: string): boolean {
    const afterPreamble = xml
        .trimStart()
        .replace(
            /^(?:(?:<\?(?:[^?]|\?(?!>))*\?>|<!--(?:[^-]|-(?!->))*-->|<!DOCTYPE[^>]*>)\s*)*/i,
            '',
        )
    const root = afterPreamble.match(
        /^<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/,
    )
    if (!root) return false

    const [, name, attributes] = root
    if (name.toLowerCase() === 'rss') return true

    const feedName = /^(?:([\w.-]+):)?feed$/.exec(name)
    if (!feedName) return false

    const prefix = feedName[1]
    const namespaceAttribute = prefix ? `xmlns:${prefix}` : 'xmlns'
    return Array.from(
        attributes.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
    ).some(
        ([, attribute, doubleQuoted, singleQuoted]) =>
            attribute === namespaceAttribute &&
            (doubleQuoted ?? singleQuoted) === 'http://www.w3.org/2005/Atom',
    )
}

export function buildPublicWebFeedCandidateUrls(pageUrl: string): string[] {
    let root: URL
    try {
        root = new URL(pageUrl)
    } catch {
        return []
    }

    return PUBLIC_WEB_FEED_PATHS.map((path) => new URL(path, root).toString())
}

export function classifyPublicWebContent(params: {
    pageUrl: string
    html?: string
    xRobotsTag?: string
    feedUrl?: string
    publicFetchUrl?: string
}): PublicWebDetectionResult {
    const evidence: PublicWebDetectionEvidence[] = []

    if (params.xRobotsTag?.trim()) {
        const decision = classifyRobotsValue(params.xRobotsTag, {
            type: 'x-robots-tag',
            value: params.xRobotsTag,
        })
        if (decision?.scope === 'user-scoped-web') {
            return { scope: decision.scope, evidence: [decision.evidence] }
        }
        if (decision) {
            evidence.push(decision.evidence)
        }
    }

    if (params.html?.trim()) {
        const robotsMetaValues = extractRobotsMetaContent(params.html)
        for (const robotsMetaValue of robotsMetaValues) {
            const robotsTokens = parseRobotsTokens(robotsMetaValue)
            if (
                robotsTokens.has('noindex') &&
                !robotsTokens.has('follow') &&
                !robotsTokens.has('nofollow')
            ) {
                evidence.push({
                    type: 'robots-meta',
                    value: robotsMetaValue,
                })
                continue
            }

            const decision = classifyRobotsValue(robotsMetaValue, {
                type: 'robots-meta',
                value: robotsMetaValue,
            })
            if (!decision) {
                continue
            }
            evidence.push(decision.evidence)
            if (decision.scope === 'user-scoped-web') {
                return { scope: decision.scope, evidence }
            }
        }

        const openGraphMetaValues = extractOpenGraphMetaContent(params.html)
        if (openGraphMetaValues.length > 0) {
            evidence.push(
                ...openGraphMetaValues.map((meta) => ({
                    type: 'open-graph-meta' as const,
                    property: meta.property,
                    ...(meta.value ? { value: meta.value } : {}),
                })),
            )
            if (params.publicFetchUrl?.trim()) {
                evidence.push({
                    type: 'public-fetch-success',
                    url: params.publicFetchUrl,
                })
            }
            return { scope: 'shared-public-web', evidence }
        }

        const canonicalUrl = extractCanonicalHref(params.html)
        if (
            canonicalUrl &&
            isSelfReferencingCanonical({
                pageUrl: params.pageUrl,
                canonicalUrl,
            })
        ) {
            evidence.push({ type: 'canonical', value: canonicalUrl })
        }
    }

    if (params.feedUrl?.trim()) {
        evidence.push({ type: 'feed', value: params.feedUrl })
    }

    return { scope: 'user-scoped-web', evidence }
}

import {
    isSubstackPostPath,
    isSubstackPublicationPostUrl,
    parseHttpUrl,
} from '@app/common/utils/url-utils/substack-url'

export {
    isSubstackPublicationHost,
    isSubstackPostPath,
    isSubstackPublicationPostUrl,
} from '@app/common/utils/url-utils/substack-url'

function getTagAttribute(tag: string, attributeName: string): string | null {
    const attributeMatch = tag.match(
        new RegExp(`${attributeName}\\s*=\\s*["']([^"']+)["']`, 'i'),
    )
    return attributeMatch?.[1]?.trim() || null
}

function resolveEvidenceUrl(
    value: string | null,
    baseUrl: string | null | undefined,
): string | null {
    if (!value) {
        return null
    }

    try {
        return new URL(value, baseUrl ?? undefined).toString()
    } catch {
        return null
    }
}

function extractSubstackEvidenceUrls(
    html: string,
    baseUrl: string | null | undefined,
): string[] {
    const urls: string[] = []

    for (const tagMatch of html.matchAll(/<link\b[^>]*>/gi)) {
        const tag = tagMatch[0]
        const rel = getTagAttribute(tag, 'rel')?.toLowerCase()
        if (!rel?.split(/\s+/).includes('canonical')) {
            continue
        }

        const url = resolveEvidenceUrl(getTagAttribute(tag, 'href'), baseUrl)
        if (url) {
            urls.push(url)
        }
    }

    for (const tagMatch of html.matchAll(/<meta\b[^>]*>/gi)) {
        const tag = tagMatch[0]
        const key = (
            getTagAttribute(tag, 'property') ??
            getTagAttribute(tag, 'name') ??
            ''
        ).toLowerCase()
        if (key !== 'og:url' && key !== 'twitter:url') {
            continue
        }

        const url = resolveEvidenceUrl(getTagAttribute(tag, 'content'), baseUrl)
        if (url) {
            urls.push(url)
        }
    }

    return urls
}

function isPostShapedUrl(url: string): boolean {
    const parsedUrl = parseHttpUrl(url)
    return parsedUrl != null && isSubstackPostPath(parsedUrl.pathname)
}

function isSubstackCdnUrl(value: string | null | undefined): boolean {
    const parsedUrl = parseHttpUrl(value)
    if (!parsedUrl) {
        return false
    }

    return parsedUrl.hostname.toLowerCase() === 'substackcdn.com'
}

export function hasSubstackHtmlEvidence(html: string | null | undefined) {
    if (!html) {
        return false
    }

    for (const tagMatch of html.matchAll(/<meta\b[^>]*>/gi)) {
        const tag = tagMatch[0]
        const key = (
            getTagAttribute(tag, 'property') ??
            getTagAttribute(tag, 'name') ??
            ''
        ).toLowerCase()
        if (
            key !== 'og:image' &&
            key !== 'og:image:url' &&
            key !== 'og:image:secure_url' &&
            key !== 'twitter:image' &&
            key !== 'twitter:image:src'
        ) {
            continue
        }

        if (isSubstackCdnUrl(getTagAttribute(tag, 'content'))) {
            return true
        }
    }

    for (const tagMatch of html.matchAll(/<link\b[^>]*>/gi)) {
        const tag = tagMatch[0]
        const rel = getTagAttribute(tag, 'rel')?.toLowerCase()
        if (!rel?.split(/\s+/).includes('preconnect')) {
            continue
        }

        if (isSubstackCdnUrl(getTagAttribute(tag, 'href'))) {
            return true
        }
    }

    return false
}

export function detectSubstackPost(params: {
    url?: string | null
    html?: string | null
}): boolean {
    if (params.url && isSubstackPublicationPostUrl(params.url)) {
        return true
    }

    if (!hasSubstackHtmlEvidence(params.html)) {
        return false
    }

    const evidenceUrls = [
        params.url ?? null,
        ...extractSubstackEvidenceUrls(params.html ?? '', params.url),
    ].filter((url): url is string => Boolean(url))

    return evidenceUrls.some(isPostShapedUrl)
}

export const LINKEDIN_ORIGIN = 'https://www.linkedin.com'
const LINKEDIN_POST_URN_REGEX = /^urn:li:(activity|share|ugcPost):(\d+)$/i
const LINKEDIN_POST_SLUG_REGEX =
    /(?:^|[-/])(activity|share|ugcPost)-(\d+)(?:[-/?#]|$)/i
const LINKEDIN_RELATIVE_FEED_UPDATE_REGEX =
    /^\/?feed\/update\/urn:li:(?:activity|share|ugcPost):\d+\/?(?:[?#].*)?$/i

export function parseLinkedInPostUrl(value: string): URL | undefined {
    const trimmed = value.trim()
    if (!trimmed) {
        return undefined
    }

    try {
        const parsedUrl = LINKEDIN_RELATIVE_FEED_UPDATE_REGEX.test(trimmed)
            ? new URL(trimmed, LINKEDIN_ORIGIN)
            : new URL(trimmed)
        const host = parsedUrl.hostname.toLowerCase()
        if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) {
            return undefined
        }

        return parsedUrl
    } catch {
        return undefined
    }
}

function normalizeLinkedInPostUrn(value: string | null): string | undefined {
    const trimmed = value?.trim()
    if (!trimmed) {
        return undefined
    }

    const urnMatch = trimmed.match(LINKEDIN_POST_URN_REGEX)
    if (urnMatch?.[1] && urnMatch[2]) {
        const urnType =
            urnMatch[1].toLowerCase() === 'ugcpost'
                ? 'ugcPost'
                : urnMatch[1].toLowerCase()
        return `urn:li:${urnType}:${urnMatch[2]}`
    }

    const slugMatch = trimmed.match(LINKEDIN_POST_SLUG_REGEX)
    if (!slugMatch?.[1] || !slugMatch[2]) {
        return undefined
    }

    const urnType =
        slugMatch[1].toLowerCase() === 'ugcpost'
            ? 'ugcPost'
            : slugMatch[1].toLowerCase()
    return `urn:li:${urnType}:${slugMatch[2]}`
}

function getLinkedInPathParts(url: URL): string[] | undefined {
    try {
        return url.pathname
            .split('/')
            .map((part) => decodeURIComponent(part).trim())
            .filter(Boolean)
    } catch {
        return undefined
    }
}

export function getLinkedInPostIdFromUrl(url: string): string | undefined {
    const parsedUrl = parseLinkedInPostUrl(url)
    if (!parsedUrl) {
        return undefined
    }

    const pathParts = getLinkedInPathParts(parsedUrl)
    if (!pathParts) {
        return undefined
    }
    const updateIndex = pathParts.findIndex((part) => part === 'update')
    const updateId = updateIndex >= 0 ? pathParts[updateIndex + 1] : undefined
    const updateUrn = normalizeLinkedInPostUrn(updateId ?? null)
    if (updateUrn) {
        return updateUrn
    }

    for (const queryValue of [
        parsedUrl.searchParams.get('activity'),
        parsedUrl.searchParams.get('targetUrn'),
    ]) {
        const queryUrn =
            normalizeLinkedInPostUrn(queryValue) ??
            (queryValue != null && /^\d+$/.test(queryValue.trim())
                ? `urn:li:activity:${queryValue.trim()}`
                : undefined)
        if (queryUrn) {
            return queryUrn
        }
    }

    for (const pathPart of pathParts) {
        const slugUrn = normalizeLinkedInPostUrn(pathPart)
        if (slugUrn) {
            return slugUrn
        }
    }

    return undefined
}

export function getLinkedInProfileIdFromUrl(url: string): string | undefined {
    let parsedUrl: URL
    try {
        parsedUrl = new URL(url.trim())
    } catch {
        return undefined
    }

    const host = parsedUrl.hostname.toLowerCase()
    if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) {
        return undefined
    }

    const [profileType, profileId] = getLinkedInPathParts(parsedUrl) ?? []
    if (profileType?.toLowerCase() !== 'in' || !profileId) {
        return undefined
    }

    return profileId.toLowerCase()
}

export function getLinkedInCompanyIdFromUrl(url: string): string | undefined {
    let parsedUrl: URL
    try {
        parsedUrl = new URL(url.trim())
    } catch {
        return undefined
    }

    const host = parsedUrl.hostname.toLowerCase()
    if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) {
        return undefined
    }

    const pathParts = parsedUrl.pathname.split('/').filter(Boolean)
    if (pathParts[0]?.toLowerCase() !== 'company' || !pathParts[1]) {
        return undefined
    }

    let companyId: string
    try {
        companyId = decodeURIComponent(pathParts[1]).trim().toLowerCase()
    } catch {
        return undefined
    }

    if (!/^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/.test(companyId)) {
        return undefined
    }

    return companyId
}

export function getCanonicalLinkedInCompanyUrl(
    url: string,
): string | undefined {
    const companyId = getLinkedInCompanyIdFromUrl(url)
    return companyId ? `${LINKEDIN_ORIGIN}/company/${companyId}` : undefined
}

export function getAbsoluteLinkedInPostUrlFromRelativeUrl(
    url: string,
): string | undefined {
    if (!LINKEDIN_RELATIVE_FEED_UPDATE_REGEX.test(url.trim())) {
        return undefined
    }

    const postId = getLinkedInPostIdFromUrl(url)
    return postId ? `${LINKEDIN_ORIGIN}/feed/update/${postId}/` : undefined
}

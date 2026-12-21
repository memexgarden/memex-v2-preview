const LINKEDIN_POST_URN_REGEX = /urn:li:(activity|share|ugcPost):(\d+)/i
const LINKEDIN_ACTIVITY_SLUG_REGEX =
    /(?:^|[-/])(?:activity|share)-(\d+)(?:[-/?#]|$)/i

function decodeHtmlEntities(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
            String.fromCodePoint(Number.parseInt(hex, 16)),
        )
        .replace(/&#([0-9]+);/g, (_match, decimal: string) =>
            String.fromCodePoint(Number.parseInt(decimal, 10)),
        )
}

function safeDecodeURIComponent(value: string): string | null {
    try {
        return decodeURIComponent(value)
    } catch {
        return null
    }
}

function getDecodedCandidates(value: string): string[] {
    const trimmed = value.trim()
    const htmlDecoded = decodeHtmlEntities(trimmed)
    const candidates = [
        trimmed,
        htmlDecoded,
        safeDecodeURIComponent(trimmed),
        safeDecodeURIComponent(htmlDecoded),
    ].filter((candidate): candidate is string => Boolean(candidate))

    return [...new Set(candidates)]
}

export function getLinkedInActivityIdFromValue(
    value: string | null | undefined,
): string | null {
    if (!value?.trim()) {
        return null
    }

    for (const candidate of getDecodedCandidates(value)) {
        const urnMatch = candidate.match(LINKEDIN_POST_URN_REGEX)
        if (urnMatch?.[2]) {
            return urnMatch[2]
        }

        const slugMatch = candidate.match(LINKEDIN_ACTIVITY_SLUG_REGEX)
        if (slugMatch?.[1]) {
            return slugMatch[1]
        }
    }

    return null
}

function normalizePostUrnType(value: string): string {
    return value.toLowerCase() === 'ugcpost' ? 'ugcPost' : value.toLowerCase()
}

export function getLinkedInActivityUrnFromValue(
    value: string | null | undefined,
): string | null {
    if (!value?.trim()) {
        return null
    }

    for (const candidate of getDecodedCandidates(value)) {
        const match = candidate.match(LINKEDIN_POST_URN_REGEX)
        if (match?.[1] && match[2]) {
            return `urn:li:${normalizePostUrnType(match[1])}:${match[2]}`
        }

        const slugMatch = candidate.match(LINKEDIN_ACTIVITY_SLUG_REGEX)
        if (slugMatch?.[1]) {
            return `urn:li:activity:${slugMatch[1]}`
        }
    }

    return null
}

export function getLinkedInActivityPostUrlFromValue(
    value: string | null | undefined,
): string | null {
    const urn = getLinkedInActivityUrnFromValue(value)
    return urn ? `https://www.linkedin.com/feed/update/${urn}/` : null
}

function normalizeComparableUrl(value: string): string | null {
    try {
        const parsed = new URL(value.trim())
        parsed.hash = ''
        parsed.search = ''
        parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/'
        return parsed.toString().toLowerCase()
    } catch {
        return null
    }
}

export function areLinkedInPostIdentitiesEqual(
    first: string | null | undefined,
    second: string | null | undefined,
): boolean {
    if (!first?.trim() || !second?.trim()) {
        return false
    }

    const firstActivityId = getLinkedInActivityIdFromValue(first)
    const secondActivityId = getLinkedInActivityIdFromValue(second)
    if (firstActivityId && secondActivityId) {
        return firstActivityId === secondActivityId
    }

    const firstUrl = normalizeComparableUrl(first)
    const secondUrl = normalizeComparableUrl(second)
    return firstUrl != null && firstUrl === secondUrl
}

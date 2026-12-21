type ElementLike = {
    getAttribute(name: string): string | null
    textContent: string | null
}

type DocumentLike = {
    querySelector(selectors: string): ElementLike | null
    querySelectorAll(
        selectors: string,
    ): ArrayLike<ElementLike> | Iterable<ElementLike>
}

const META_DATE_SELECTORS = [
    'meta[property="article:published_time"]',
    'meta[property="og:published_time"]',
    'meta[name="parsely-pub-date"]',
    'meta[name="publish_date"]',
    'meta[name="publish-date"]',
    'meta[name="pubdate"]',
    'meta[name="citation_publication_date"]',
    'meta[name="dc.date"]',
    'meta[name="dc.date.issued"]',
    'meta[itemprop="datePublished"]',
    'meta[name="date"]',
] as const

const TIME_DATE_SELECTORS = [
    'time[itemprop="datePublished"][datetime]',
    'time[pubdate][datetime]',
] as const

const JSON_LD_PUBLISH_DATE_KEYS = ['datePublished', 'dateCreated'] as const
const JSON_LD_MODIFIED_DATE_KEYS = ['dateModified'] as const
const MAX_RECURSION_DEPTH = 20

export function isWikipediaArticleUrl(url: string | undefined): boolean {
    if (!url) {
        return false
    }

    try {
        const parsedUrl = new URL(url)
        return (
            parsedUrl.hostname === 'wikipedia.org' ||
            parsedUrl.hostname.endsWith('.wikipedia.org')
        )
    } catch {
        return false
    }
}

function normalizeDateCandidate(
    value: string | null | undefined,
): string | undefined {
    const normalized = value?.trim()
    if (!normalized?.length || normalized.length > 200) {
        return undefined
    }

    return Number.isNaN(Date.parse(normalized)) ? undefined : normalized
}

function extractPublishDateFromJsonLdValue(
    value: unknown,
    seen: Set<unknown>,
    dateKeys: readonly string[],
    depth = 0,
): string | undefined {
    if (value == null || depth > MAX_RECURSION_DEPTH) {
        return undefined
    }

    if (Array.isArray(value)) {
        for (const entry of value) {
            const match = extractPublishDateFromJsonLdValue(
                entry,
                seen,
                dateKeys,
                depth + 1,
            )
            if (match) {
                return match
            }
        }
        return undefined
    }

    if (typeof value !== 'object') {
        return undefined
    }

    if (seen.has(value)) {
        return undefined
    }
    seen.add(value)

    const record = value as Record<string, unknown>
    for (const key of dateKeys) {
        if (typeof record[key] === 'string') {
            const match = normalizeDateCandidate(record[key])
            if (match) {
                return match
            }
        }
    }

    for (const nestedValue of Object.values(record)) {
        const match = extractPublishDateFromJsonLdValue(
            nestedValue,
            seen,
            dateKeys,
            depth + 1,
        )
        if (match) {
            return match
        }
    }

    return undefined
}

function extractJsonLdDateFromDocument(
    document: DocumentLike,
    dateKeys: readonly string[],
): string | undefined {
    for (const script of Array.from(
        document.querySelectorAll('script[type="application/ld+json"]'),
    )) {
        const text = script.textContent?.trim()
        if (!text) {
            continue
        }

        try {
            const parsed = JSON.parse(text)
            const match = extractPublishDateFromJsonLdValue(
                parsed,
                new Set(),
                dateKeys,
            )
            if (match) {
                return match
            }
        } catch {
            continue
        }
    }

    return undefined
}

function extractWikipediaFooterLastModifiedDate(
    document: DocumentLike,
): string | undefined {
    const lastModifiedText = document
        .querySelector('#footer-info-lastmod')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim()
    const match = lastModifiedText?.match(
        /last edited on (.*?)(?:\s*\(UTC\))?\./i,
    )

    return normalizeDateCandidate(match?.[1]?.replace(', at ', ' '))
}

export function extractPublishDateFromDocument(
    document: DocumentLike,
    options: { url?: string } = {},
): string | undefined {
    if (isWikipediaArticleUrl(options.url)) {
        const latestRevisionDate =
            extractJsonLdDateFromDocument(
                document,
                JSON_LD_MODIFIED_DATE_KEYS,
            ) ?? extractWikipediaFooterLastModifiedDate(document)
        if (latestRevisionDate) {
            return latestRevisionDate
        }
    }

    for (const selector of META_DATE_SELECTORS) {
        const match = normalizeDateCandidate(
            document.querySelector(selector)?.getAttribute('content'),
        )
        if (match) {
            return match
        }
    }

    for (const selector of TIME_DATE_SELECTORS) {
        const match = normalizeDateCandidate(
            document.querySelector(selector)?.getAttribute('datetime'),
        )
        if (match) {
            return match
        }
    }

    const jsonLdDate = extractJsonLdDateFromDocument(
        document,
        JSON_LD_PUBLISH_DATE_KEYS,
    )
    if (jsonLdDate) {
        return jsonLdDate
    }

    return undefined
}

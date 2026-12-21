function getNonEmptyHtml(value: string | null | undefined): string | undefined {
    const trimmed = value?.trim()
    return trimmed ? (value ?? undefined) : undefined
}

export function hasSubstackPaywallElement(
    html: string | null | undefined,
): boolean {
    if (!html) {
        return false
    }

    return (
        /<div\b[^>]*\bdata-testid\s*=\s*["']paywall["'][^>]*>/i.test(html) ||
        /<div\b[^>]*\bdata-component-name\s*=\s*["']paywall["'][^>]*>/i.test(
            html,
        )
    )
}

export function selectPageLikeSaveHtml(params: {
    fetchedHtml?: string | null
    providedHtml?: string | null
}): string | undefined {
    const fetchedHtml = getNonEmptyHtml(params.fetchedHtml)
    const providedHtml = getNonEmptyHtml(params.providedHtml)

    if (
        providedHtml &&
        hasSubstackPaywallElement(fetchedHtml) &&
        !hasSubstackPaywallElement(providedHtml)
    ) {
        return providedHtml
    }

    return fetchedHtml ?? providedHtml
}

export type SearchQueryDateFilter = { from?: string; to?: string }

// Route short retrieval-date queries through the planner too.
// Ignore dates inside straight or curly double quotes.
export function hasSearchQueryTimeFrame(query: string): boolean {
    const unquoted = query.replace(/"[^"]*"|“[^”]*”/gu, ' ')
    return /\b(?:(?:last|past|previous)\s+(?:(?:\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+)?(?:days?|weeks?|months?|years?)|this\s+(?:week|month|year)|today|yesterday|(?:since|before|after|between)\s+\d{4}(?:-\d{2}(?:-\d{2})?)?)\b/i.test(
        unquoted,
    )
}

export function parseSearchDateFilter(value: unknown): SearchQueryDateFilter {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Search date filter must be an object')
    }
    const input = value as Record<string, unknown>
    const parseDate = (date: unknown): string | undefined => {
        if (date == null) {
            return undefined
        }
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            throw new Error('Search date bounds must use YYYY-MM-DD')
        }
        const timestamp = Date.parse(`${date}T00:00:00.000Z`)
        if (
            !Number.isFinite(timestamp) ||
            new Date(timestamp).toISOString().slice(0, 10) !== date
        ) {
            throw new Error('Search date bound is not a valid calendar date')
        }
        return date
    }
    const from = parseDate(input.from)
    const to = parseDate(input.to)
    if ((!from && !to) || (from && to && from > to)) {
        throw new Error('Search date filter must contain an ordered date range')
    }
    return { from, to }
}

export function intersectSearchDateFilter(
    timeRange: { start?: number; end?: number },
    dateFilter: SearchQueryDateFilter | undefined,
): { start?: number; end?: number } {
    if (!dateFilter) {
        return timeRange
    }
    const filter = parseSearchDateFilter(dateFilter)
    const starts = [
        timeRange.start,
        filter.from ? Date.parse(`${filter.from}T00:00:00.000Z`) : undefined,
    ].filter((value): value is number => value != null)
    const ends = [
        timeRange.end,
        filter.to ? Date.parse(`${filter.to}T23:59:59.999Z`) : undefined,
    ].filter((value): value is number => value != null)
    // A disjoint intersection stays empty; never widen an explicit UI filter.
    return {
        start: starts.length ? Math.max(...starts) : undefined,
        end: ends.length ? Math.min(...ends) : undefined,
    }
}

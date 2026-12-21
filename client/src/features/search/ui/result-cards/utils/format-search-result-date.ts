import {
    DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT,
    DEFAULT_SEARCH_RESULT_DATE_SHORT_FORMAT,
    type SearchResultDateFormatConfig,
} from '@app/common/features/users/types'

const RESULT_MONTH_NAMES = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
]
const SHORT_RESULT_DATE_PATTERN = /^mmm[\s./-]+dd$/i
const LONG_RESULT_DATE_PATTERN = /^mmm[\s./-]+dd(?:,\s*|[\s./-]+)yyyy$/i
const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const YEAR_MS = 365 * DAY_MS

export const formatDate = (date: number) => new Date(date).toLocaleDateString()

export const resolveSearchResultDateValue = (entity: {
    unsaved?: boolean
    created_at: number | string | Date
    published_at?: unknown
}): {
    publishedAt?: number
    shouldUsePublishedDate: boolean
    dateValue: number | string | Date
} => {
    const publishedAt =
        typeof entity.published_at === 'number' &&
        Number.isFinite(entity.published_at)
            ? entity.published_at
            : undefined
    const shouldUsePublishedDate =
        entity.unsaved === true && publishedAt != null
    return {
        publishedAt,
        shouldUsePublishedDate,
        dateValue: shouldUsePublishedDate ? publishedAt : entity.created_at,
    }
}

export const formatDateTime = (dateValue: number | string | Date) =>
    new Date(dateValue).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
    })

const normalizeSearchResultDatePattern = (
    pattern: string | undefined,
    fallback: string,
    validator: RegExp,
): string => {
    const trimmedPattern = pattern?.trim()
    if (!trimmedPattern || !validator.test(trimmedPattern)) {
        return fallback
    }

    return trimmedPattern
}

const formatDateWithPattern = (
    date: Date,
    pattern: string | undefined,
    fallback: string,
    validator: RegExp,
): string => {
    const resolvedPattern = normalizeSearchResultDatePattern(
        pattern,
        fallback,
        validator,
    )

    return resolvedPattern
        .replace(/mmm/i, RESULT_MONTH_NAMES[date.getMonth()] ?? '')
        .replace(/dd/i, String(date.getDate()).padStart(2, '0'))
        .replace(/yyyy/i, String(date.getFullYear()))
}

export const formatSearchResultDate = (
    dateValue: number | string | Date,
    config?: SearchResultDateFormatConfig,
): string => {
    if (
        dateValue == null ||
        dateValue === '' ||
        dateValue === 0 ||
        dateValue === '0'
    ) {
        return ''
    }

    const date = new Date(dateValue)
    if (Number.isNaN(date.getTime()) || date.getTime() <= 0) {
        return ''
    }

    const elapsedMs = Date.now() - date.getTime()

    if (elapsedMs >= 0) {
        if (elapsedMs < HOUR_MS) {
            return `${Math.max(1, Math.floor(elapsedMs / MINUTE_MS))}m ago`
        }

        if (elapsedMs < DAY_MS) {
            return `${Math.max(1, Math.floor(elapsedMs / HOUR_MS))}h ago`
        }
    }

    if (elapsedMs < YEAR_MS) {
        return formatDateWithPattern(
            date,
            config?.shortDatePattern,
            DEFAULT_SEARCH_RESULT_DATE_SHORT_FORMAT,
            SHORT_RESULT_DATE_PATTERN,
        )
    }

    return formatDateWithPattern(
        date,
        config?.longDatePattern,
        DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT,
        LONG_RESULT_DATE_PATTERN,
    )
}

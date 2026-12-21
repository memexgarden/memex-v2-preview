import { normalizePublishedAt } from './normalize-published-at'

const LEGACY_ORIGIN_DATE_KEYS = [
    'date',
    'published_date',
    'publishedDate',
    'publishedAt',
] as const

const normalizeCalendarDateString = (value: string): number | undefined => {
    const yearMatch = /^(\d{4})$/.exec(value)
    if (yearMatch) {
        return Date.UTC(Number(yearMatch[1]), 0, 1)
    }

    const yearMonthMatch = /^(\d{4})-(\d{2})$/.exec(value)
    if (yearMonthMatch) {
        return Date.UTC(
            Number(yearMonthMatch[1]),
            Number(yearMonthMatch[2]) - 1,
            1,
        )
    }

    return undefined
}

export function normalizeContentEntityOriginDate(
    value: unknown,
): number | undefined {
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (!trimmed) {
            return undefined
        }

        return (
            normalizeCalendarDateString(trimmed) ??
            normalizePublishedAt(trimmed)
        )
    }

    return normalizePublishedAt(value)
}

const getFirstNormalizedOriginDate = (
    metadata: Record<string, unknown>,
): number | undefined => {
    const existingPublishedAt = normalizeContentEntityOriginDate(
        metadata.published_at,
    )
    if (existingPublishedAt != null) {
        return existingPublishedAt
    }

    for (const key of LEGACY_ORIGIN_DATE_KEYS) {
        const normalized = normalizeContentEntityOriginDate(metadata[key])
        if (normalized != null) {
            return normalized
        }
    }

    const pdfLlmMetadata = metadata.pdf_llm_metadata
    if (
        pdfLlmMetadata != null &&
        typeof pdfLlmMetadata === 'object' &&
        !Array.isArray(pdfLlmMetadata)
    ) {
        return normalizeContentEntityOriginDate(
            (pdfLlmMetadata as Record<string, unknown>).date,
        )
    }

    return undefined
}

export function normalizeContentEntityOriginDateFields(
    metadata: Record<string, unknown>,
): Record<string, unknown> {
    const normalizedPublishedAt = getFirstNormalizedOriginDate(metadata)
    const output = { ...metadata }

    for (const key of LEGACY_ORIGIN_DATE_KEYS) {
        delete output[key]
    }

    if (
        output.pdf_llm_metadata != null &&
        typeof output.pdf_llm_metadata === 'object' &&
        !Array.isArray(output.pdf_llm_metadata)
    ) {
        const { date: _date, ...pdfLlmMetadata } =
            output.pdf_llm_metadata as Record<string, unknown>
        if (
            pdfLlmMetadata.confidence != null &&
            typeof pdfLlmMetadata.confidence === 'object' &&
            !Array.isArray(pdfLlmMetadata.confidence)
        ) {
            const { date: _dateConfidence, ...confidence } =
                pdfLlmMetadata.confidence as Record<string, unknown>
            pdfLlmMetadata.confidence = confidence
        }
        output.pdf_llm_metadata = pdfLlmMetadata
    }

    if (normalizedPublishedAt != null) {
        output.published_at = normalizedPublishedAt
    } else {
        delete output.published_at
    }

    return output
}

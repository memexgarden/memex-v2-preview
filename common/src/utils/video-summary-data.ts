import type {
    StructuredVideoChapter,
    StructuredVideoChapters,
    StructuredVideoSummary,
    StructuredVideoSummaryEvidenceFragment,
    StructuredVideoSummaryPoint,
    StructuredVideoSummarySignalTag,
    LocalizedStructuredVideoSummaryData,
    LocalizedStructuredVideoChapterData,
} from '@app/common/features/video-summary/types'

const STRUCTURED_VIDEO_SUMMARY_SIGNAL_TAG_SET =
    new Set<StructuredVideoSummarySignalTag>([
        'spicy',
        'novel',
        'hidden_knowledge',
        'insider',
        'backstory',
        'gossip',
        'practical',
        'metric',
        'example',
        'announcement',
        'context',
    ])

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

function normalizeLanguage(language: string | undefined): string {
    const normalized = language?.trim().toLowerCase().replace(/_/g, '-') ?? ''
    if (!normalized) {
        return 'en'
    }

    return normalized
}

function normalizeOptionalTimestamp(value: unknown): number | null {
    if (value == null) {
        return null
    }

    const parsed =
        typeof value === 'number' || isNonEmptyString(value)
            ? Number(value)
            : Number.NaN
    if (!Number.isFinite(parsed)) {
        return null
    }

    return Math.max(0, Math.floor(parsed))
}

function normalizeSources(value: unknown): number[] {
    if (!Array.isArray(value)) {
        return []
    }

    return Array.from(
        new Set(
            value
                .map((source) => {
                    if (typeof source === 'number' && Number.isFinite(source)) {
                        return source
                    }
                    if (isNonEmptyString(source)) {
                        const parsed = Number(source)
                        return Number.isFinite(parsed) ? parsed : null
                    }
                    return null
                })
                .filter((source): source is number => source != null)
                .map((source) => Math.max(0, Math.floor(source))),
        ),
    ).sort((a, b) => a - b)
}

function normalizeOneSentence(value: string): string {
    const normalized = value.replace(/\s+/g, ' ').trim()
    const sentenceMatch = normalized.match(/^.*?[.!?](?:\s|$)/)
    if (!sentenceMatch?.[0]) {
        return normalized
    }

    return sentenceMatch[0].trim()
}

function normalizeSignalTags(
    value: unknown,
): StructuredVideoSummarySignalTag[] {
    if (!Array.isArray(value)) {
        return []
    }

    return Array.from(
        new Set(
            value
                .map((tag) =>
                    isNonEmptyString(tag)
                        ? tag.trim().toLowerCase()
                        : undefined,
                )
                .filter(
                    (tag): tag is StructuredVideoSummarySignalTag =>
                        tag != null &&
                        STRUCTURED_VIDEO_SUMMARY_SIGNAL_TAG_SET.has(
                            tag as StructuredVideoSummarySignalTag,
                        ),
                ),
        ),
    )
}

function normalizeEvidenceFragment(
    value: unknown,
): StructuredVideoSummaryEvidenceFragment | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const record = value as Record<string, unknown>
    const text = isNonEmptyString(record.text) ? record.text.trim() : ''
    const sources = normalizeSources(record.sources)
    if (!text || sources.length === 0) {
        return null
    }

    return {
        text,
        sources,
    }
}

export function normalizeStructuredVideoSummaryPoint(
    value: unknown,
): StructuredVideoSummaryPoint | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const record = value as Record<string, unknown>
    const text = isNonEmptyString(record.text) ? record.text.trim() : ''
    const sources = normalizeSources(record.sources)
    const evidenceFragments = Array.isArray(record.evidence_fragments)
        ? record.evidence_fragments
              .map(normalizeEvidenceFragment)
              .filter(
                  (
                      fragment,
                  ): fragment is StructuredVideoSummaryEvidenceFragment =>
                      fragment != null,
              )
        : []

    if (!text || sources.length === 0 || evidenceFragments.length === 0) {
        return null
    }

    return {
        text,
        signal_tags: normalizeSignalTags(record.signal_tags),
        sources,
        evidence_fragments: evidenceFragments,
    }
}

function normalizeStructuredVideoSummaryPoints(
    value: unknown,
): StructuredVideoSummaryPoint[] {
    if (!Array.isArray(value)) {
        return []
    }

    return value
        .map(normalizeStructuredVideoSummaryPoint)
        .filter((point): point is StructuredVideoSummaryPoint => point != null)
}

export function normalizeStructuredVideoSummary(
    value: unknown,
    fallbackLanguage: string = 'en',
): StructuredVideoSummary | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const record = value as Record<string, unknown>
    const overview = isNonEmptyString(record.overview)
        ? record.overview.trim()
        : ''
    const generatedAt =
        typeof record.generated_at === 'number' &&
        Number.isFinite(record.generated_at)
            ? Math.max(0, Math.floor(record.generated_at))
            : Date.now()
    const sourceLanguage = isNonEmptyString(record.source_language)
        ? normalizeLanguage(record.source_language)
        : normalizeLanguage(fallbackLanguage)
    const interestingPoints = normalizeStructuredVideoSummaryPoints(
        record.interesting_points,
    )
    const practicalTakeaways = normalizeStructuredVideoSummaryPoints(
        record.practical_takeaways,
    )
    const supportingContext = normalizeStructuredVideoSummaryPoints(
        record.supporting_context,
    )

    if (
        record.version !== 1 ||
        !overview ||
        interestingPoints.length +
            practicalTakeaways.length +
            supportingContext.length ===
            0
    ) {
        return null
    }

    return {
        version: 1,
        generated_at: generatedAt,
        source_language: sourceLanguage,
        overview,
        interesting_points: interestingPoints,
        practical_takeaways: practicalTakeaways,
        supporting_context: supportingContext,
    }
}

export function normalizeStructuredVideoSummaryMap(
    value: unknown,
    options?: { defaultLanguage?: string },
): LocalizedStructuredVideoSummaryData {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    const defaultLanguage = normalizeLanguage(options?.defaultLanguage)
    const normalized: LocalizedStructuredVideoSummaryData = {}

    for (const [rawLanguage, rawSummary] of Object.entries(
        value as Record<string, unknown>,
    )) {
        const language = normalizeLanguage(rawLanguage || defaultLanguage)
        const summary = normalizeStructuredVideoSummary(rawSummary, language)
        if (summary) {
            normalized[language] = summary
        }
    }

    return normalized
}

export function selectPreferredStructuredVideoSummaryData(
    value: unknown,
    requestedLanguage: string = 'en',
): { language: string; value: StructuredVideoSummary } | null {
    const normalized = normalizeStructuredVideoSummaryMap(value, {
        defaultLanguage: requestedLanguage,
    })
    const requested = normalizeLanguage(requestedLanguage)
    const baseLanguage = requested.split('-')[0] ?? requested
    const candidates = [
        requested,
        baseLanguage,
        'en',
        ...Object.keys(normalized).sort(),
    ]

    for (const language of candidates) {
        const summary = normalized[language]
        if (summary) {
            return {
                language,
                value: summary,
            }
        }
    }

    return null
}

export function withStructuredVideoSummaryData(
    value: unknown,
    language: string,
    summary: StructuredVideoSummary,
): LocalizedStructuredVideoSummaryData {
    const normalizedLanguage = normalizeLanguage(language)
    const normalizedSummary = normalizeStructuredVideoSummary(
        summary,
        normalizedLanguage,
    )

    return {
        ...normalizeStructuredVideoSummaryMap(value, {
            defaultLanguage: normalizedLanguage,
        }),
        ...(normalizedSummary
            ? {
                  [normalizedLanguage]: normalizedSummary,
              }
            : {}),
    }
}

export function normalizeStructuredVideoChapter(
    value: unknown,
): StructuredVideoChapter | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const record = value as Record<string, unknown>
    const start = normalizeOptionalTimestamp(record.start)
    const rawEnd = normalizeOptionalTimestamp(record.end)
    const title = isNonEmptyString(record.title) ? record.title.trim() : ''
    const summary = isNonEmptyString(record.summary)
        ? normalizeOneSentence(record.summary)
        : ''
    const sources = normalizeSources(record.sources)

    if (start == null || !title || !summary || sources.length === 0) {
        return null
    }

    return {
        start,
        end: rawEnd != null && rawEnd > start ? rawEnd : null,
        title,
        summary,
        sources,
    }
}

function normalizeStructuredVideoChapterTimeline(
    value: unknown,
): StructuredVideoChapter[] {
    if (!Array.isArray(value)) {
        return []
    }

    const chapters = value
        .map(normalizeStructuredVideoChapter)
        .filter((chapter): chapter is StructuredVideoChapter => chapter != null)
        .sort((first, second) => first.start - second.start)
    const uniqueChapters: StructuredVideoChapter[] = []
    const seenStarts = new Set<number>()

    for (const chapter of chapters) {
        if (seenStarts.has(chapter.start)) {
            continue
        }
        seenStarts.add(chapter.start)
        uniqueChapters.push(chapter)
    }

    return uniqueChapters.map((chapter, index) => {
        const nextChapter = uniqueChapters[index + 1]
        const cappedEnd =
            chapter.end != null &&
            nextChapter &&
            chapter.end > nextChapter.start
                ? nextChapter.start
                : chapter.end

        return {
            ...chapter,
            end:
                cappedEnd != null && cappedEnd > chapter.start
                    ? cappedEnd
                    : null,
        }
    })
}

export function normalizeStructuredVideoChapters(
    value: unknown,
    fallbackLanguage: string = 'en',
    fallbackSourceLanguage: string = fallbackLanguage,
): StructuredVideoChapters | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const record = value as Record<string, unknown>
    const generatedAt =
        typeof record.generated_at === 'number' &&
        Number.isFinite(record.generated_at)
            ? Math.max(0, Math.floor(record.generated_at))
            : Date.now()
    const language = isNonEmptyString(record.language)
        ? normalizeLanguage(record.language)
        : normalizeLanguage(fallbackLanguage)
    const sourceLanguage = isNonEmptyString(record.source_language)
        ? normalizeLanguage(record.source_language)
        : normalizeLanguage(fallbackSourceLanguage)
    const chapters = normalizeStructuredVideoChapterTimeline(record.chapters)

    if (record.version !== 1 || chapters.length === 0) {
        return null
    }

    return {
        version: 1,
        generated_at: generatedAt,
        language,
        source_language: sourceLanguage,
        chapters,
    }
}

export function normalizeStructuredVideoChapterMap(
    value: unknown,
    options?: { defaultLanguage?: string; defaultSourceLanguage?: string },
): LocalizedStructuredVideoChapterData {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    const defaultLanguage = normalizeLanguage(options?.defaultLanguage)
    const defaultSourceLanguage = normalizeLanguage(
        options?.defaultSourceLanguage ?? options?.defaultLanguage,
    )
    const normalized: LocalizedStructuredVideoChapterData = {}

    for (const [rawLanguage, rawChapters] of Object.entries(
        value as Record<string, unknown>,
    )) {
        const language = normalizeLanguage(rawLanguage || defaultLanguage)
        const chapters = normalizeStructuredVideoChapters(
            rawChapters,
            language,
            defaultSourceLanguage,
        )
        if (chapters) {
            normalized[language] = chapters
        }
    }

    return normalized
}

export function selectStructuredVideoChaptersData(
    value: unknown,
    requestedLanguage: string = 'en',
): { language: string; value: StructuredVideoChapters } | null {
    const normalized = normalizeStructuredVideoChapterMap(value, {
        defaultLanguage: requestedLanguage,
    })
    const requested = normalizeLanguage(requestedLanguage)
    const chapters = normalized[requested]

    return chapters
        ? {
              language: requested,
              value: chapters,
          }
        : null
}

export function withStructuredVideoChapterData(
    value: unknown,
    language: string,
    chapters: StructuredVideoChapters,
): LocalizedStructuredVideoChapterData {
    const normalizedLanguage = normalizeLanguage(language)
    const normalizedChapters = normalizeStructuredVideoChapters(
        chapters,
        normalizedLanguage,
        chapters.source_language,
    )

    return {
        ...normalizeStructuredVideoChapterMap(value, {
            defaultLanguage: normalizedLanguage,
            defaultSourceLanguage: chapters.source_language,
        }),
        ...(normalizedChapters
            ? {
                  [normalizedLanguage]: normalizedChapters,
              }
            : {}),
    }
}

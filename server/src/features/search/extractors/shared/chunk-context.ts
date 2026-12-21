const MAX_CONTEXT_TEXT_CHARS = 140
const GENERIC_TITLES = new Set([
    'home',
    'homepage',
    'untitled',
    'document',
    'article',
    'page',
])

export type ChunkContextLine = {
    label: string
    value: string | null | undefined
    minLength?: number
    skipGeneric?: boolean
}

export function applyChunkContext(params: {
    contextLines: ChunkContextLine[]
    bodyText: string
}): string {
    const bodyText = normalizeChunkBodyText(params.bodyText)
    const contextLines = params.contextLines.flatMap((line) => {
        const label = line.label.trim()
        if (label.length === 0) {
            return []
        }

        const value = normalizeContextText(line.value ?? '')
        if (
            !isMeaningfulContextText({
                value,
                minLength: line.minLength,
                skipGeneric:
                    line.skipGeneric ?? label.toLowerCase() === 'title',
            })
        ) {
            return []
        }

        return [`${label}: ${value}`]
    })

    return contextLines.length > 0
        ? `${contextLines.join('\n')}\n\n${bodyText}`
        : bodyText
}

export function normalizeContextText(text: string): string {
    return normalizeChunkBodyText(text).slice(0, MAX_CONTEXT_TEXT_CHARS)
}

export function normalizeForContextComparison(text: string): string {
    return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

export function isMeaningfulContextText(params: {
    value: string
    minLength?: number
    skipGeneric?: boolean
}): boolean {
    const normalized = normalizeForContextComparison(params.value)
    const minLength = params.minLength ?? 1
    if (normalized.length < minLength) {
        return false
    }

    return !params.skipGeneric || !GENERIC_TITLES.has(normalized)
}

function normalizeChunkBodyText(text: string): string {
    return text.replace(/\r\n/g, '\n').trim()
}

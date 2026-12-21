const SOCIAL_CHUNK_MIN_CHARS = 300
const MIN_SOCIAL_NAME_PART_LENGTH = 3

type ChunkUnit = {
    text: string
    paragraphIndex: number
}

type ChunkAccumulator = {
    text: string
    firstParagraphIndex: number
    lastParagraphIndex: number
}

function normalizeBlockText(text: string): string {
    return text.replace(/\s+/g, ' ').trim()
}

function splitParagraphIntoSentences(paragraph: string): string[] {
    const normalized = normalizeBlockText(paragraph)
    if (normalized.length === 0) {
        return []
    }

    const sentences = normalized
        .split(/(?<=[.!?])\s+/)
        .map(normalizeBlockText)
        .filter((sentence) => sentence.length > 0)

    return sentences.length > 0 ? sentences : [normalized]
}

function buildChunkUnits(text: string): ChunkUnit[] {
    const normalized = text.replace(/\r\n/g, '\n').trim()
    if (normalized.length === 0) {
        return []
    }

    const paragraphs = normalized
        .split(/\n\s*\n+/)
        .map((paragraph) => paragraph.trim())
        .filter((paragraph) => paragraph.length > 0)

    const baseParagraphs = paragraphs.length > 0 ? paragraphs : [normalized]

    return baseParagraphs.flatMap((paragraph, paragraphIndex) =>
        splitParagraphIntoSentences(paragraph).map((sentence) => ({
            text: sentence,
            paragraphIndex,
        })),
    )
}

function appendUnitToChunk(
    current: ChunkAccumulator | null,
    unit: ChunkUnit,
): ChunkAccumulator {
    if (!current) {
        return {
            text: unit.text,
            firstParagraphIndex: unit.paragraphIndex,
            lastParagraphIndex: unit.paragraphIndex,
        }
    }

    const separator =
        unit.paragraphIndex === current.lastParagraphIndex ? ' ' : '\n\n'

    return {
        text: `${current.text}${separator}${unit.text}`,
        firstParagraphIndex: current.firstParagraphIndex,
        lastParagraphIndex: unit.paragraphIndex,
    }
}

export function packSocialTextIntoChunks(
    text: string,
    minChars: number = SOCIAL_CHUNK_MIN_CHARS,
): string[] {
    const units = buildChunkUnits(text)
    if (units.length === 0) {
        return []
    }

    const chunks: ChunkAccumulator[] = []
    let current: ChunkAccumulator | null = null

    for (const unit of units) {
        current = appendUnitToChunk(current, unit)

        if (current.text.length >= minChars) {
            chunks.push(current)
            current = null
        }
    }

    if (current) {
        if (chunks.length === 0 || current.text.length >= minChars) {
            chunks.push(current)
        } else {
            const previous = chunks[chunks.length - 1]
            const separator =
                current.firstParagraphIndex === previous.lastParagraphIndex
                    ? ' '
                    : '\n\n'
            chunks[chunks.length - 1] = {
                text: `${previous.text}${separator}${current.text}`,
                firstParagraphIndex: previous.firstParagraphIndex,
                lastParagraphIndex: current.lastParagraphIndex,
            }
        }
    }

    return chunks.map((chunk) => chunk.text)
}

export function normalizeSocialHandle(handle: string): string {
    return handle.trim().replace(/^@+/, '').toLowerCase()
}

export function normalizeSocialDisplayName(name: string): string {
    const normalized = name
        .trim()
        .normalize('NFKD')
        .toLowerCase()
        .replace(/['\u2019]/g, '')
        .replace(/\p{Mark}+/gu, '')
        .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    return normalized.length > 0
        ? normalized
        : name.trim().normalize('NFKD').toLowerCase().replace(/\s+/g, ' ')
}

export function extractSocialDisplayNameParts(name: string): string[] {
    const normalized = normalizeSocialDisplayName(name)
    if (normalized.length === 0) {
        return []
    }

    return [
        ...new Set(
            normalized
                .split(' ')
                .filter(
                    (part) =>
                        part.length >= MIN_SOCIAL_NAME_PART_LENGTH &&
                        /[\p{Letter}\p{Number}]/u.test(part),
                ),
        ),
    ]
}

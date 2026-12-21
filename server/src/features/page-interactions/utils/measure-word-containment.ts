const SHINGLE_WORDS = 4
const SHORT_REFERENCE_WORDS = 15

const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'word' })

/** Lowercased words; Intl.Segmenter also splits CJK and Thai text into words. */
export function tokenizeWords(text: string): string[] {
    const words: string[] = []
    for (const segment of WORD_SEGMENTER.segment(text)) {
        if (segment.isWordLike) {
            words.push(segment.segment.toLowerCase())
        }
    }
    return words
}

function getShingles(words: string[], size: number): Set<string> {
    const shingles = new Set<string>()
    for (let index = 0; index + size <= words.length; index += 1) {
        shingles.add(words.slice(index, index + size).join(' '))
    }
    return shingles
}

/**
 * Returns a measure of how much of a reference text the candidate contains:
 * the share of the reference's 4-word shingles found in the candidate, or of
 * its words for a reference under 15 words. Null for an empty reference.
 */
export function createWordContainmentMeasure(
    candidateWords: string[],
): (referenceWords: string[]) => number | null {
    const candidateShingles = new Map<number, Set<string>>()
    return (referenceWords) => {
        if (referenceWords.length === 0) {
            return null
        }
        const size =
            referenceWords.length < SHORT_REFERENCE_WORDS ? 1 : SHINGLE_WORDS
        let candidate = candidateShingles.get(size)
        if (!candidate) {
            candidate = getShingles(candidateWords, size)
            candidateShingles.set(size, candidate)
        }
        const reference = getShingles(referenceWords, size)
        let shared = 0
        for (const shingle of reference) {
            if (candidate.has(shingle)) {
                shared += 1
            }
        }
        return shared / reference.size
    }
}

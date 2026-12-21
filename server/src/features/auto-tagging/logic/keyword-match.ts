const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The keyword's whitespace-separated tokens must appear literally, in order,
 * separated by any run of characters that are not letters, marks or digits.
 * Word boundaries apply only at keyword ends that are letters or digits, so
 * "art" does not match "start" but "!!!" matches "wow!!!". Apostrophes and
 * hyphens in the text separate words: "art" matches "art's" and
 * "machine learning" matches "machine-learning".
 */
export function matchesKeyword(text: string, keyword: string): boolean {
    const tokens = keyword.trim().split(/\s+/u)
    if (tokens[0].length === 0) {
        return true
    }
    const first = tokens[0]
    const last = tokens[tokens.length - 1]
    const start = WORD_CHAR.test(first[0]) ? '(?<![\\p{L}\\p{M}\\p{N}])' : ''
    const end = WORD_CHAR.test(last[last.length - 1])
        ? '(?![\\p{L}\\p{M}\\p{N}])'
        : ''
    const body = tokens.map(escapeRegExp).join('[^\\p{L}\\p{M}\\p{N}]+')
    return new RegExp(`${start}${body}${end}`, 'iu').test(text)
}

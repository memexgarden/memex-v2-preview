export type LatexSegment = {
    type: 'latex'
    text: string
    displayMode: boolean
}

export type TextSegment = {
    type: 'text'
    text: string
}

export type TextOrLatexSegment = LatexSegment | TextSegment

function findLatexClosingDelimiter(params: {
    text: string
    startIndex: number
    delimiter: string
}): number {
    let searchIndex = params.startIndex

    while (searchIndex < params.text.length) {
        const closingIndex = params.text.indexOf(params.delimiter, searchIndex)
        if (closingIndex === -1) {
            return -1
        }

        if (closingIndex === 0 || params.text[closingIndex - 1] !== '\\') {
            return closingIndex
        }

        searchIndex = closingIndex + params.delimiter.length
    }

    return -1
}

function getLatexOpeningDelimiter(
    text: string,
    index: number,
): { open: string; close: string; displayMode: boolean } | null {
    if (text.startsWith('$$', index)) {
        return { open: '$$', close: '$$', displayMode: true }
    }

    if (text.startsWith('\\[', index)) {
        return { open: '\\[', close: '\\]', displayMode: true }
    }

    if (text.startsWith('\\(', index)) {
        return { open: '\\(', close: '\\)', displayMode: false }
    }

    if (
        text[index] === '$' &&
        text[index + 1] !== '$' &&
        !/\s/.test(text[index + 1] ?? '') &&
        !/[0-9]/.test(text[index + 1] ?? '')
    ) {
        return { open: '$', close: '$', displayMode: false }
    }

    return null
}

export function splitLatexSegments(text: string): TextOrLatexSegment[] {
    const segments: TextOrLatexSegment[] = []
    let textStart = 0
    let index = 0

    while (index < text.length) {
        const delimiter = getLatexOpeningDelimiter(text, index)
        if (delimiter == null) {
            index += 1
            continue
        }

        const latexStart = index + delimiter.open.length
        const latexEnd = findLatexClosingDelimiter({
            text,
            startIndex: latexStart,
            delimiter: delimiter.close,
        })
        if (latexEnd === -1) {
            index += delimiter.open.length
            continue
        }

        const latexText = text.slice(latexStart, latexEnd).trim()
        if (!latexText) {
            index += delimiter.open.length
            continue
        }

        if (index > textStart) {
            segments.push({ type: 'text', text: text.slice(textStart, index) })
        }

        segments.push({
            type: 'latex',
            text: latexText,
            displayMode: delimiter.displayMode,
        })

        index = latexEnd + delimiter.close.length
        textStart = index
    }

    if (textStart < text.length) {
        segments.push({ type: 'text', text: text.slice(textStart) })
    }

    return segments.length > 0 ? segments : [{ type: 'text', text }]
}

export function getStandaloneDisplayLatex(text: string): LatexSegment | null {
    const segments = splitLatexSegments(text.trim())

    return segments.length === 1 &&
        segments[0].type === 'latex' &&
        segments[0].displayMode
        ? segments[0]
        : null
}

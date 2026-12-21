import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { extractTextFromTiptapJSON } from '@app/common/features/annotations/util/extract-text-from-tiptap'

export function extractAnnotationCompiledText(
    row: Record<string, unknown>,
): string {
    if (typeof row.text === 'string' && row.text.trim().length > 0) {
        return row.text
    }

    if (row.content && typeof row.content === 'object') {
        return extractTextFromTiptapJSON({
            content: row.content as JSONContent,
        }).trim()
    }

    return ''
}

export function splitAnnotationSections(compiledText: string): {
    mainText: string
    referenceTexts: string[]
} {
    const chunks = compiledText
        .split('\n====\n')
        .map((chunk) => chunk.trim())
        .filter((chunk) => chunk.length > 0)

    return {
        mainText: chunks[0] ?? '',
        referenceTexts: chunks.slice(1),
    }
}

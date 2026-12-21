import { Extension } from '@tiptap/core'

export type ParagraphTextAlign = 'left' | 'center' | 'right' | 'justify'

const TEXT_ALIGNS: ReadonlySet<string> = new Set([
    'left',
    'center',
    'right',
    'justify',
])

function parseTextAlign(value: string | null): ParagraphTextAlign | null {
    return value != null && TEXT_ALIGNS.has(value)
        ? (value as ParagraphTextAlign)
        : null
}

/**
 * Keeps `attrs.textAlign` on paragraphs (markdown table cell alignment) so
 * the JSON round-trips without loss. Schema only: no alignment commands.
 */
export const ParagraphTextAlignExtension = Extension.create({
    name: 'memexParagraphTextAlign',
    addGlobalAttributes() {
        return [
            {
                types: ['paragraph'],
                attributes: {
                    textAlign: {
                        default: null,
                        parseHTML: (element: HTMLElement) =>
                            parseTextAlign(
                                element.getAttribute('data-text-align') ??
                                    (element.style.textAlign || null),
                            ),
                        renderHTML: (attributes: {
                            textAlign?: ParagraphTextAlign | null
                        }) =>
                            attributes.textAlign
                                ? { 'data-text-align': attributes.textAlign }
                                : {},
                    },
                },
            },
        ]
    },
})

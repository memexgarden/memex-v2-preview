import { Extension } from '@tiptap/core'
import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'

interface SearchHighlightOptions {
    query: string
    highlightClass: string
    literal: boolean
}

/**
 * The pattern of the search terms in `query`, one capture group around all of
 * them, or null when no term is long enough. The editor's decorations and
 * static content (`ui/static-document-content.tsx`) mark the same matches with it.
 */
export const getSearchHighlightPattern = ({
    query,
    literal,
}: {
    query: string | undefined
    literal: boolean
}): RegExp | null => {
    if (!query || !query.trim()) return null

    const trimmedQuery = literal ? query.trim() : query.trim().toLowerCase()
    let terms: string[] = []

    if (literal) {
        terms = [trimmedQuery]
    } else if (
        trimmedQuery.startsWith('"') &&
        !trimmedQuery.slice(1).includes('"')
    ) {
        terms = [trimmedQuery.slice(1)].filter((term) => term.length > 2)
    } else {
        const exactMatchRegex = /"([^"]+)"/g
        const exactMatches = [...trimmedQuery.matchAll(exactMatchRegex)].map(
            (m) => m[1],
        )
        const queryWithoutExact = trimmedQuery.replace(exactMatchRegex, '')
        const otherTerms = queryWithoutExact
            .split(/\s+/)
            .filter((term) => term.length > 2)
        terms = [...exactMatches, ...otherTerms].filter(Boolean)
    }

    if (terms.length === 0) return null

    const escapedTerms = terms.map((term) =>
        term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    )
    return new RegExp(`(${escapedTerms.join('|')})`, literal ? 'giu' : 'gi')
}

export const SearchHighlightExtension =
    Extension.create<SearchHighlightOptions>({
        name: 'searchHighlight',

        addOptions() {
            return {
                query: '',
                highlightClass: 'search-highlight',
                literal: false,
            }
        },

        addProseMirrorPlugins() {
            return [
                new Plugin({
                    props: {
                        decorations: (state) => {
                            const regex = getSearchHighlightPattern({
                                query: this.options.query,
                                literal: this.options.literal,
                            })
                            if (regex == null) return null

                            const { doc } = state
                            const decorations: Decoration[] = []

                            doc.descendants((node, pos) => {
                                if (node.isText) {
                                    const text = node.text ?? ''
                                    let match: RegExpExecArray | null

                                    while (
                                        (match = regex.exec(text)) !== null
                                    ) {
                                        const index = match.index
                                        const len = match[0].length

                                        if (len > 0) {
                                            decorations.push(
                                                Decoration.inline(
                                                    pos + index,
                                                    pos + index + len,
                                                    {
                                                        class: this.options
                                                            .highlightClass,
                                                        ...(this.options.literal
                                                            ? {
                                                                  'data-chat-search-match':
                                                                      '',
                                                              }
                                                            : {}),
                                                    },
                                                ),
                                            )
                                        }
                                    }
                                }
                            })

                            return DecorationSet.create(doc, decorations)
                        },
                    },
                }),
            ]
        },
    })

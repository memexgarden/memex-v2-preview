import { Extension } from '@tiptap/core'
import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        StreamAnimation: {
            setAnimationEnabled: (enabled: boolean) => ReturnType
            resetSegmentIndex: () => ReturnType
        }
    }
}

export const StreamAnimationExtension = Extension.create<{
    enabled: boolean
    segmentIndex: number
}>({
    name: 'StreamAnimation',

    addOptions() {
        return {
            enabled: true,
            segmentIndex: 0,
        }
    },

    addCommands() {
        return {
            setAnimationEnabled: (enabled: boolean) => () => {
                this.options.enabled = enabled
                return true
            },
            resetSegmentIndex: () => () => {
                this.options.segmentIndex = 0
                return true
            },
        }
    },

    addProseMirrorPlugins() {
        const extension = this as unknown as typeof StreamAnimationExtension

        return [
            new Plugin({
                props: {
                    decorations: (state) => {
                        if (!extension.options.enabled) return null

                        const { doc } = state
                        const decorations: Decoration[] = []

                        doc.descendants((node, pos) => {
                            if (node.isText) {
                                const text = node.text ?? ''
                                const regex = /(\S+\s*)/g
                                let match: RegExpExecArray | null

                                while ((match = regex.exec(text)) !== null) {
                                    const segment = match[0]
                                    const index = match.index
                                    const len = segment.length

                                    if (len > 0) {
                                        decorations.push(
                                            Decoration.inline(
                                                pos + index,
                                                pos + index + len,
                                                {
                                                    class: 'stream-text',
                                                },
                                            ),
                                        )
                                    }
                                }
                            } else if (
                                node.type.name !== 'doc' &&
                                node.type.name !== 'paragraph'
                            ) {
                                decorations.push(
                                    Decoration.node(pos, pos + node.nodeSize, {
                                        class: 'stream-node',
                                    }),
                                )
                            }
                        })

                        return DecorationSet.create(doc, decorations)
                    },
                },
            }),
        ]
    },
})

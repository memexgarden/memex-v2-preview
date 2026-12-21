import type { Extensions } from '@tiptap/core'
import { Image } from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { StarterKit } from '@tiptap/starter-kit'
// The schema only needs the maths nodes. This extension has Tiptap's nodes
// and loads KaTeX on first render, so static content does not bundle it.
import { Mathematics } from './extensions/offscreen-mathematics-extension'
import { ParagraphTextAlignExtension } from './extensions/paragraph-text-align-extension'
import { MemexImageView } from './ui/image-node'
import { BlockMention, InlineMention, InlineUser } from './ui/nodes'

export const MemexImage = Image.extend({
    addNodeView() {
        return ReactNodeViewRenderer(MemexImageView)
    },
    addAttributes() {
        return {
            ...this.parent?.(),
            contentId: {
                default: null,
                parseHTML: (element) =>
                    element.getAttribute('data-content-id') ||
                    element.getAttribute('contentId'),
                renderHTML: (attributes) => ({
                    'data-content-id': attributes.contentId,
                }),
            },
            width: { default: null },
            height: { default: null },
        }
    },
})

/**
 * How the editor's maths renders, and maths in static content.
 */
export const MEMEX_KATEX_OPTIONS = {
    output: 'mathml',
    throwOnError: false,
    strict: false,
} as const

/**
 * The extensions that make up the schema of a Memex document: its nodes,
 * marks and attributes, without editing behaviour. Static content builds its
 * schema from them, so each node, mark or attribute extension of
 * `MemexEditorLogic.getEditorOptions` belongs here too.
 */
export const createMemexDocumentExtensions = (): Extensions => [
    StarterKit,
    TaskList,
    TaskItem.configure({ nested: true }),
    MemexImage,
    InlineMention,
    InlineUser,
    BlockMention,
    Mathematics.configure({ katexOptions: MEMEX_KATEX_OPTIONS }),
    TableKit.configure({ table: { resizable: false } }),
    ParagraphTextAlignExtension,
]

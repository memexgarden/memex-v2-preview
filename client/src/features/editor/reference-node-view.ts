import type { NodeViewProps } from '@tiptap/react'

/**
 * What a reference node view reads from its editor. A live Tiptap editor
 * gives it, and so does a static document (`static-document.ts`), which
 * renders the same node views without an editor.
 */
export type ReferenceNodeViewEditor = {
    readonly isEditable: boolean
    readonly state: { readonly doc: NodeViewProps['node'] }
    getJSON: NodeViewProps['editor']['getJSON']
    /** The element around the document; null before it mounts. */
    readonly view: { readonly dom: Element | null }
}

export type ReferenceNodeViewProps = {
    node: NodeViewProps['node']
    editor: ReferenceNodeViewEditor
    getPos: NodeViewProps['getPos']
    deleteNode: NodeViewProps['deleteNode']
}

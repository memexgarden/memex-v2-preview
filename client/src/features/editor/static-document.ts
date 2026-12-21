import {
    createDocument,
    getSchemaByResolvedExtensions,
    resolveExtensions,
    type Content,
    type Extensions,
} from '@tiptap/core'
import type { Node as ProseMirrorNode, Schema } from '@tiptap/pm/model'
import { createMemexDocumentExtensions } from './document-extensions'
import type { ReferenceNodeViewEditor } from './reference-node-view'

/**
 * A Memex document to render without an editor: its ProseMirror nodes, and
 * what reference node views read from an editor.
 */
export class StaticDocument {
    readonly editor: ReferenceNodeViewEditor
    private readonly positions = new Map<ProseMirrorNode, number>()

    constructor(
        readonly doc: ProseMirrorNode,
        getRootElement: () => Element | null,
    ) {
        doc.descendants((node, position) => {
            this.positions.set(node, position)
        })
        this.editor = {
            isEditable: false,
            state: { doc },
            getJSON: () => doc.toJSON(),
            view: {
                get dom() {
                    return getRootElement()
                },
            },
        }
    }

    /** The position of `node` in the document, as Tiptap's `getPos` gives it. */
    getPosition = (node: ProseMirrorNode): number | undefined =>
        this.positions.get(node)
}

type StaticDocumentSchema = { extensions: Extensions; schema: Schema }

let staticDocumentSchema: StaticDocumentSchema | null = null

/** The editor's schema and its resolved extensions, built on first use. */
export const getStaticDocumentSchema = (): StaticDocumentSchema => {
    if (staticDocumentSchema == null) {
        const extensions = resolveExtensions(createMemexDocumentExtensions())
        staticDocumentSchema = {
            extensions,
            schema: getSchemaByResolvedExtensions(extensions),
        }
    }
    return staticDocumentSchema
}

/**
 * The document of `content` in the editor's schema. Content the schema does
 * not accept becomes an empty document, as it does in the editor.
 */
export const createStaticDocument = (
    content: Content,
    getRootElement: () => Element | null,
): StaticDocument =>
    new StaticDocument(
        createDocument(
            content,
            getStaticDocumentSchema().schema,
            {},
            { errorOnInvalidContent: false },
        ),
        getRootElement,
    )

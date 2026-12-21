import type { Editor } from '@tiptap/core'
import type { Content, JSONContent } from '@tiptap/react'
import { Logic } from '@app/common/features/core/logic/logic'
import {
    getContentEntityIdentityIds,
    resolveContentEntityByAnyId,
} from '@/ui-scripts/content-entity-cache'
import type { ExtUIContextType } from '@/ui-scripts/types'

interface RetainedEditorDocumentInputs {
    editorId: string
    content?: Content
    currentContentEntityId?: string
}

interface RetainedEditorDocument {
    document: JSONContent
    selection: { from: number; to: number }
    editorId: string
    ownerContent: string | undefined
    contentEntityIds: Set<string>
}

interface RetainedEditorDocumentDeps {
    globalLogic: ExtUIContextType['globalLogic']
    initialInputs: RetainedEditorDocumentInputs
}

/**
 * Tiptap destroys its editor when a React Activity hides it, and creates a new
 * one from the owner's content when it shows again. This keeps what the user
 * typed for that new editor, unless the owner changed the content or the editor
 * now belongs to another content item.
 */
export class RetainedEditorDocumentLogic extends Logic<
    RetainedEditorDocumentDeps,
    Record<string, never>
> {
    private retained: RetainedEditorDocument | null = null

    constructor(deps: RetainedEditorDocumentDeps) {
        super({ deps, initialState: {} })
    }

    /** Tiptap's `onBeforeCreate`, which runs before the editor reads its content. */
    handleBeforeCreate = ({ editor }: { editor: Editor }): void => {
        const retained = this.takeRetainedDocument()
        if (retained) {
            editor.options.content = retained.document
            editor.on('create', () => {
                editor.commands.setTextSelection(retained.selection)
            })
        }
        editor.on('destroy', () => this.retainDocument(editor))
    }

    private retainDocument(editor: Editor): void {
        if (!editor.isEditable) return
        const { from, to } = editor.state.selection
        this.retained = {
            document: editor.getJSON(),
            selection: { from, to },
            editorId: this.currentInputs.editorId,
            ownerContent: JSON.stringify(this.currentInputs.content),
            contentEntityIds: this.getContentEntityIds(),
        }
    }

    private takeRetainedDocument(): RetainedEditorDocument | null {
        const retained = this.retained
        this.retained = null
        if (
            !retained ||
            retained.editorId !== this.currentInputs.editorId ||
            retained.ownerContent !== JSON.stringify(this.currentInputs.content)
        ) {
            return null
        }
        // Saving a page changes its id, so the two sets only have to meet.
        const ids = this.getContentEntityIds()
        const isSameContentEntity =
            ids.size === 0
                ? retained.contentEntityIds.size === 0
                : [...ids].some((id) => retained.contentEntityIds.has(id))
        return isSameContentEntity ? retained : null
    }

    private getContentEntityIds(): Set<string> {
        const state = this.deps.globalLogic.state
        const id =
            this.currentInputs.currentContentEntityId ??
            state.currentContentEntity
        return getContentEntityIdentityIds(
            resolveContentEntityByAnyId(state, id),
            id,
        )
    }
}

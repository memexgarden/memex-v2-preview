import type { MemexEditorRef } from './ui'
import type { ContentEntity } from '@app/common/features/page-interactions/types'

export type EditorReferenceInsertTarget = 'agent-chat' | 'notes'

export type EditorReferenceInsertRequest = {
    id: number
    target: EditorReferenceInsertTarget
    editorId: string
    contentId: ContentEntity['id']
    contentEntity?: ContentEntity
    searchChunkContext?: string
}

interface ReferenceEditorRegistry {
    getEditor(editorId: string): MemexEditorRef | null
    waitForEditor?(
        editorId: string,
        options: {
            timeoutMs?: number
            requireReady?: boolean
            requireEmpty?: boolean
        },
    ): Promise<MemexEditorRef | null>
    setActiveEditorId(editorId: string): void
}

export async function waitForEditorReady(params: {
    globalLogic: Pick<ReferenceEditorRegistry, 'getEditor' | 'waitForEditor'>
    editorId: string
    timeoutMs?: number
    requireReady?: boolean
    requireEmpty?: boolean
}): Promise<MemexEditorRef | null> {
    if (typeof params.globalLogic.waitForEditor === 'function') {
        return params.globalLogic.waitForEditor(params.editorId, {
            timeoutMs: params.timeoutMs,
            requireReady: params.requireReady,
            requireEmpty: params.requireEmpty,
        })
    }

    const editor = params.globalLogic.getEditor?.(params.editorId)
    if (!editor) {
        return null
    }
    if (
        params.requireReady === true &&
        typeof editor.isReady === 'function' &&
        !editor.isReady()
    ) {
        return null
    }
    if (params.requireEmpty === true && !editor.isEmpty()) {
        return null
    }

    return editor
}

export async function addReferenceToEditor(params: {
    globalLogic: ReferenceEditorRegistry
    editorId: string
    contentId: string
    searchChunkContext?: string
    focus?: 'focus' | 'focusWithoutHostScroll'
    forceFocus?: boolean
    requireEmpty?: boolean
    setActiveEditor?: boolean
}): Promise<MemexEditorRef | null> {
    const editor = await waitForEditorReady({
        globalLogic: params.globalLogic,
        editorId: params.editorId,
        requireEmpty: params.requireEmpty,
    })
    if (!editor) {
        return null
    }

    if (params.setActiveEditor !== false) {
        params.globalLogic.setActiveEditorId(params.editorId)
    }

    await editor.addMention({
        contentId: params.contentId,
        searchChunkContext: params.searchChunkContext,
    })

    if (params.focus === 'focus') {
        editor.focus(params.forceFocus)
    } else {
        editor.focusWithoutHostScroll(params.forceFocus)
    }

    return editor
}

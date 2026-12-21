import type { Content, JSONContent } from '@tiptap/react'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type {
    EditorCommandRequest,
    EditorConfirmEditOptions,
} from '@/features/dashboard/types'
import type { MemexReferenceActivation } from './ui/contexts'
import type { AddMentionOptions, MemexEditorLogicProps } from './logic'
import type { MemexReferenceStorageAttrs } from './reference-utils'

export interface MemexEditorProps extends Omit<
    MemexEditorLogicProps,
    keyof ExtUIContextType | 'commandActions'
> {
    externalReferenceCounters?: Record<string, number>
    onReferenceActivate?: (params: MemexReferenceActivation) => boolean | void
}

export interface MemexEditorRef {
    isReady: () => boolean
    waitUntilReady: (timeoutMs?: number) => Promise<void>
    focus: (force?: boolean) => void
    focusWithoutHostScroll: (force?: boolean) => void
    focusEndWithoutHostScroll: (force?: boolean) => void
    getEditorJSONState: () => JSONContent
    getEditorHtmlState: () => string
    getSelectedText: () => string
    insertVoiceProcessingPlaceholder: (params: {
        id: string
        label: string
    }) => boolean
    replaceVoiceProcessingPlaceholder: (id: string, content: Content) => boolean
    removeVoiceProcessingPlaceholder: (id: string) => boolean
    setContent: (content: Content) => void
    insertStructuredContentAtCursor: (
        content: Content,
        options?: {
            startOnNewLine?: boolean
        },
    ) => void
    appendStructuredContent: (content: Content) => void
    appendText: (text: string) => void
    addMention: (
        mention: MemexReferenceStorageAttrs,
        options?: AddMentionOptions,
    ) => void | Promise<void>
    appendContent: (content: string) => void // html string - appends to end
    getEditorId: () => string
    insertImageFromBase64: (imageBase64: string) => Promise<void>
    clearContent: () => void
    confirmEdit: (options?: EditorConfirmEditOptions) => void
    executeEditorCommand: (request: EditorCommandRequest) => Promise<boolean>
    cancelEdit: () => void
    onBlur: () => void
    isEmpty: () => boolean
    isFocused: () => boolean
    isEditable: () => boolean
    setAnimationEnabled: (enabled: boolean) => void
    resetSegmentIndex: () => void
}

export interface ExternalReferenceSearchRequest {
    editorId: string
    onClose: () => void
}

export type { MemexEditorWithRuntimeProps } from './ui'
export type { MemexEditorContext } from './ui/contexts'
export type { MemexStaticContentProps } from './ui/static-content'

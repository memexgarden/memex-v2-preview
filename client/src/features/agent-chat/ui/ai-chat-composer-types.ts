import type { JSONContent } from '@tiptap/core'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { EditorConfirmEditOptions } from '@/features/dashboard/types'

export interface AIChatComposerProps {
    editorId: string
    content?: JSONContent
    selectedModelValue: string
    hasOpenRouterKey: boolean
    readOnly?: boolean
    isRunning?: boolean
    hidePrimaryAction?: boolean
    hideFooterActions?: boolean
    editMode?: 'edit' | 'view'
    modelSelectionEnabled?: boolean
    providerNativeModelSelector?: boolean
    availableModelsLoadState: TaskState
    selectedModelIds: string[]
    onContentRendered?: () => void
    onModelSelectorOpen?: () => void
    onDraftContentChanged?: (content: JSONContent) => void
    onContentChanged?: (content: JSONContent) => void
    onConfirm: (options?: EditorConfirmEditOptions) => void
    onFocus?: () => void
    onReadOnlyActivation?: () => void
    onInitialDisplayReady?: () => void
    debugAskAIEnabled?: boolean
}

export type AIChatReferenceRequest = {
    id: number
    editorId: string
    contentEntityId: ContentEntity['id']
    contentEntity?: ContentEntity
    searchChunkContext?: string
}

export interface ReferencePersistenceStats {
    selectorSaveFailed: number
    linkFailed: number
    linksCreated: number
}

export interface ReferencePersistenceResult {
    success: boolean
    stats: ReferencePersistenceStats
    errorMessage: string | null
}

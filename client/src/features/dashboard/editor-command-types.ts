import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { JSONContent } from '@tiptap/core'

export type AgentChatEditorCommandTarget = 'agent-chat'
export type EditorCommandTarget =
    | AgentChatEditorCommandTarget
    | 'notes'
    | 'editor'
export type EditorCommandRouting =
    | 'last-active-editor'
    | 'new-draft'
    | 'explicit'

export type EditorConfirmEditOptions = {
    instantExecute?: boolean
    saveAsPrivate?: boolean
    userActionId?: string
}

export type EditorOperation =
    | {
          type: 'setDocumentContent'
          content: JSONContent
          contentEntities?: ContentEntity[]
      }
    | {
          type: 'insertReference'
          contentEntityId: ContentEntity['id']
          tagId?: string
          contentEntity?: ContentEntity
          searchChunkContext?: string
          onlyIfEditorEmpty?: boolean
      }
    | {
          type: 'appendHtml'
          html: string
          plainText?: string
      }
    | {
          type: 'focus'
          mode?:
              | 'focus'
              | 'focusWithoutHostScroll'
              | 'focusEndWithoutHostScroll'
          force?: boolean
      }
    | {
          type: 'confirmEdit'
          options?: EditorConfirmEditOptions
      }
    | {
          type: 'clearContent'
      }

export type EditorCommandPostAction = {
    type: 'sendAgentChatMessage'
    bypassAuthGate?: boolean
    bypassClientActionGate?: boolean
    providerRuntimeConnectionId?: string
}

export type EditorCommandRequest = {
    id?: number
    target: EditorCommandTarget
    routing?: EditorCommandRouting
    editorId?: string
    threadId?: string
    messageId?: number
    operations: EditorOperation[]
    skipIfAgentThreadExists?: boolean
    requireReady?: boolean
    requireEmpty?: boolean
    timeoutMs?: number
    postAction?: EditorCommandPostAction
}

export function isAgentChatEditorCommandTarget(
    target: EditorCommandTarget,
): target is AgentChatEditorCommandTarget {
    return target === 'agent-chat'
}

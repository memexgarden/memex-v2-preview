import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type { RpcCallOptions } from '@/features/web-extension-rpc'
import type {
    ChatThread,
    ChatThreadQueryOptions,
} from '@app/common/features/ai-chat/storage/types'
import type {
    ChatThreadEntity,
    ContentEntity,
} from '@app/common/features/page-interactions/types'
import type {
    AIChatModelSpeed,
    AIChatNonStreamingOptions,
    AIChatThreadSaveInput,
    OpenRouterMessage,
    OpenRouterModelSummary,
    ProviderOwnedChatSourcePreparationInput,
    ProviderOwnedChatSourcePreparationOutput,
} from '@app/common/features/ai-chat/types'
import type { AIThinkingLevel } from '@app/common/features/prompt-templates/storage/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import type { AIModelSelection } from '@app/common/features/entitlements/ai-billing'
import type { SaveContentUnsavedReference } from '@app/common/features/page-interactions/cloud-functions/types'
import type { AiExecutionRequest } from '@app/common/features/ai-runtime/executions'

export type AIChatBackgroundEvent =
    | {
          type: 'chatMessageStreamPart'
          message: string
      }
    | {
          type: 'chatMessageStreamEnd'
      }
    | {
          type: 'chatMessageStreamError'
          error: Error
      }
    | {
          type: 'referencePreparationTranscribingPostVideo'
          preparationId: string
      }

export interface AIChatStreamRequest {
    userActionId: string
    modelSelection: AIModelSelection
    threadId: string
    messageId: number
    mode: 'fast' | 'deep'
    model?: string
    thinkingLevel?: AIThinkingLevel
    /** Standard or fast mode; fast only for models that support it. */
    speed?: AIChatModelSpeed
    /** The provider's own web search; on unless false. */
    includeWebResults?: boolean
    editorContentJson: JSONContent
    additionalSelectedContentIds?: string[]
    unsavedReferences?: SaveContentUnsavedReference[]
    conversationRestart?: AiExecutionRequest['conversationRestart']
    restartFromConversationMessageIndex?: number
}

export type AIChatStreamEvent =
    | {
          type: 'references'
          references: ContentEntity[]
      }
    | {
          type: 'content'
          content: string
      }
    | {
          /** Reasoning the provider exposed for display, as it streams. */
          type: 'reasoning'
          content: string
      }
    | {
          type: 'reset'
      }
    | {
          type: 'complete'
          threadId: string
          assistantMessageId: number
          nextDraftMessageId: number
          hydratedUserContentEntityIds: string[]
          hydratedReferenceIdMap?: Record<string, string>
      }
    | {
          type: 'context_pending'
          contentEntityIds: string[]
          retryAfterMs: number
      }
    | {
          type?: never
          error: string
          errorCode?: string
      }

export interface AIChatBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<AIChatBackgroundEvent> {
    saveThread(
        thread: Omit<AIChatThreadSaveInput, 'created_at' | 'updated_at'>,
        isUpdate: boolean,
    ): Promise<{ id: string }>
    getThreadEntity(threadId: string): Promise<ChatThreadEntity | null>
    getThreadReferences(threadId: string): Promise<ContentEntity[] | null>
    getThread(threadId: string): Promise<ContentEntity[] | null>
    getThreads(
        query: string,
        options?: ChatThreadQueryOptions,
        rpcOptions?: RpcCallOptions,
    ): Promise<ChatThread[]>
    deleteThread(threadId: string): Promise<void>
    isDebugAskAIEnabled(): Promise<boolean>
    llmRequestNonStreamingFn(
        messages: OpenRouterMessage[],
        mode: string,
        options?: AIChatNonStreamingOptions,
    ): Promise<string>
    fetchOpenRouterModels(
        openRouterApiKey?: string,
        modelIds?: string[],
    ): Promise<OpenRouterModelSummary[]>
    streamChat(
        request: AIChatStreamRequest | OpenRouterMessage[],
        mode?: string,
        options?: unknown,
    ): AsyncIterableIterator<AIChatStreamEvent>
}

export interface AIChatBackgroundState {}

export type AgentChatBackgroundEvent = AIChatBackgroundEvent

/** @deprecated Legacy thread-storage RPC surface. */
export type AgentChatBackgroundRemoteInterface = Pick<
    AIChatBackgroundRemoteInterface,
    | 'saveThread'
    | 'getThreadEntity'
    | 'getThreadReferences'
    | 'getThread'
    | 'getThreads'
    | 'deleteThread'
    | 'isDebugAskAIEnabled'
    | 'events'
> & {
    prepareProviderRuntimeReferences(
        input: ProviderOwnedChatSourcePreparationInput,
        options?: RpcCallOptions,
    ): Promise<ProviderOwnedChatSourcePreparationOutput>
}

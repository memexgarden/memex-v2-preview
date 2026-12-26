import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { RpcCallOptions } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type {
  ChatThread,
  ChatThreadQueryOptions,
} from "@app/common/features/ai-chat/storage/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  AIChatModelSpeed,
  AIChatNonStreamingOptions,
  AIChatThreadSaveInput,
  OpenRouterMessage,
  OpenRouterModelSummary,
  ProviderOwnedChatSourcePreparationInput,
  ProviderOwnedChatSourcePreparationOutput,
} from "@app/common/features/ai-chat/types";
import type { AIThinkingLevel } from "@app/common/features/prompt-templates/storage/types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import type { AIModelSelection } from "@app/common/features/entitlements/types";
import type { SaveContentUnsavedReference } from "@app/common/features/page-interactions/handlers/types";
import type {
  AiExecution,
  AiExecutionRequest,
  AiExecutionStartRequest,
} from "@app/common/features/ai-runtime/services/types";

type AIChatBackgroundEvent =
  | {
      type: "chatMessageStreamPart";
      message: string;
    }
  | {
      type: "chatMessageStreamEnd";
    }
  | {
      type: "chatMessageStreamError";
      error: Error;
    }
  | {
      type: "referencePreparationTranscribingPostVideo";
      preparationId: string;
    };

export interface AIChatStreamRequest {
  userActionId: string;
  modelSelection: AIModelSelection;
  threadId: string;
  messageId: number;
  mode: "fast" | "deep";
  model?: string;
  thinkingLevel?: AIThinkingLevel;
  /** Standard or fast mode; fast only for models that support it. */
  speed?: AIChatModelSpeed;
  /** The provider's own web search; on unless false. */
  includeWebResults?: boolean;
  editorContentJson: JSONContent;
  additionalSelectedContentIds?: string[];
  unsavedReferences?: SaveContentUnsavedReference[];
  conversationRestart?: AiExecutionRequest["conversationRestart"];
  restartFromConversationMessageIndex?: number;
}

export interface ProviderRuntimeChatStart {
  references: ProviderOwnedChatSourcePreparationInput;
  /** The start request without the sources, which the preparation gives. */
  execution: Omit<AiExecutionStartRequest, "sourcePackets">;
}

export interface ProviderRuntimeChatStarted extends Pick<
  ProviderOwnedChatSourcePreparationOutput,
  "contentEntities" | "contentEntityIds" | "hydratedReferenceIdMap"
> {
  execution: AiExecution;
  referencePreparationMs: number;
}

export type AIChatStreamEvent =
  | {
      type: "references";
      references: ContentEntity[];
    }
  | {
      type: "content";
      content: string;
    }
  | {
      /** Reasoning the provider exposed for display, as it streams. */
      type: "reasoning";
      content: string;
    }
  | {
      type: "reset";
    }
  | {
      type: "complete";
      threadId: string;
      assistantMessageId: number;
      nextDraftMessageId: number;
      hydratedUserContentEntityIds: string[];
      hydratedReferenceIdMap?: Record<string, string>;
    }
  | {
      type: "context_pending";
      contentEntityIds: string[];
      retryAfterMs: number;
    }
  | {
      type?: never;
      error: string;
      errorCode?: string;
    };

interface AIChatBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<AIChatBackgroundEvent> {
  saveThread(
    thread: Omit<AIChatThreadSaveInput, "created_at" | "updated_at">,
    isUpdate: boolean,
  ): Promise<{ id: string }>;
  getThreadReferences(
    threadId: string,
    rpcOptions?: RpcCallOptions,
  ): Promise<ContentEntity[] | null>;
  getThread(
    threadId: string,
    rpcOptions?: RpcCallOptions,
  ): Promise<ContentEntity[] | null>;
  getThreads(
    query: string,
    options?: ChatThreadQueryOptions,
    rpcOptions?: RpcCallOptions,
  ): Promise<ChatThread[]>;
  deleteThread(threadId: string): Promise<void>;
  isDebugAskAIEnabled(): Promise<boolean>;
  llmRequestNonStreamingFn(
    messages: OpenRouterMessage[],
    mode: string,
    options?: AIChatNonStreamingOptions,
  ): Promise<string>;
  fetchOpenRouterModels(
    openRouterApiKey?: string,
    modelIds?: string[],
  ): Promise<OpenRouterModelSummary[]>;
  streamChat(
    request: AIChatStreamRequest | OpenRouterMessage[],
    mode?: string,
    options?: unknown,
  ): AsyncIterableIterator<AIChatStreamEvent>;
}

export type AgentChatBackgroundEvent = AIChatBackgroundEvent;

/** @deprecated Legacy thread-storage RPC surface. */
export type AgentChatBackgroundRemoteInterface = Pick<
  AIChatBackgroundRemoteInterface,
  | "saveThread"
  | "getThreadReferences"
  | "getThread"
  | "getThreads"
  | "deleteThread"
  | "isDebugAskAIEnabled"
  | "events"
> & {
  startProviderRuntimeChat(
    input: ProviderRuntimeChatStart,
    options?: RpcCallOptions,
  ): Promise<ProviderRuntimeChatStarted | null>;
  stopProviderRuntimeChat(executionId: string): Promise<boolean>;
};

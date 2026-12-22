import type { JSONContent } from "@tiptap/core";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { AIChatStreamRequest, AIChatStreamEvent } from "../logic/types";
import type { AgentChatState } from "../utils/agent-chat-state";
import type { AiExecution } from "@app/common/features/ai-runtime";
import type { ActiveChatStreamSession } from "./chat-stream-lifecycle";
import type {
  AIChatLogicIdentityDependencies,
  AIChatLogicProps,
  AIChatState,
} from "./ai-chat-logic-types";

/**
 * Fields of the AI chat Logic that its operation functions read and change.
 * The Logic owns the object.
 */
export interface AIChatLogicFields {
  latestStreamRequestId: number;
  activeStreamSession: ActiveChatStreamSession | null;
  stoppingStreamSession: ActiveChatStreamSession | null;
  activeProviderExecutionId: string | undefined;
}

/**
 * What the AI chat Logic gives to its operation functions. Each operation
 * module types its context as the members that it uses.
 */
export interface AIChatOperationContext {
  deps: AIChatLogicIdentityDependencies;
  fields: AIChatLogicFields;
  getState: () => Readonly<AIChatState>;
  setState: (updates: Partial<AIChatState>) => void;
  getInputs: () => AIChatLogicProps;
  getSignal: () => AbortSignal;
  buildAssistantContentFromMarkdown: (
    markdown: string,
    promptReferenceIdsByNumber?: ReadonlyMap<number, string>,
  ) => JSONContent;
  cacheContentEntities: (entities: ContentEntity[]) => void;
  completeAgentActivity: (
    agentChat: AgentChatState,
    nowMs: number,
  ) => AgentChatState;
  ensureReferenceCounterForRenderedContentId: (
    referenceId: ContentEntity["id"],
  ) => number;
  getEditorCacheId: (id: string) => string;
  handleSendMessageError: (error: unknown, context?: string) => void;
  insufficientCreditsDisplayMessage: () => string;
  normalizeRuntimeReferenceId: (
    referenceId: ContentEntity["id"],
  ) => ContentEntity["id"];
  refreshProviderConnectionsAfterAuthFailure: () => Promise<void>;
  runAgentChat: (
    session: ActiveChatStreamSession,
    request: AIChatStreamRequest,
    callbacks: {
      onExecutionAccepted?: (execution: AiExecution) => Promise<void>;
      onEvent: (event: AIChatStreamEvent) => void;
    },
  ) => Promise<void>;
  sendNextQueuedFollowUpMessage: () => Promise<void>;
  syncAgentActivityClock: (
    agentChat: AgentChatState,
    isStreaming?: boolean,
  ) => void;
}

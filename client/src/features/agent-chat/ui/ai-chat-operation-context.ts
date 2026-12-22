import type { JSONContent } from "@tiptap/core";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { AIThinkingLevel } from "@app/common/features/prompt-templates/storage/types";
import type { AIChatStreamRequest, AIChatStreamEvent } from "../logic/types";
import type { AIModelSelection } from "@app/common/features/entitlements/ai-billing";
import type { AgentChatState } from "../utils/agent-chat-state";
import type { AiExecution } from "@app/common/features/ai-runtime";
import type { ActiveChatStreamSession } from "./chat-stream-lifecycle";
import type {
  AIChatGlobalState,
  AIChatLogicIdentityDependencies,
  AIChatLogicProps,
  AIChatState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import type { CachedContentEntity } from "@/features/global-ui-state/types";
import type { sendMessage } from "./ai-chat-send-message";

/**
 * Fields of the AI chat Logic that its operation functions read and change.
 * The Logic owns the object.
 */
export interface AIChatLogicFields {
  latestStreamRequestId: number;
  activeStreamSession: ActiveChatStreamSession | null;
  stoppingStreamSession: ActiveChatStreamSession | null;
  activeProviderExecutionId: string | undefined;
  // Thread owned by another user (e.g. the onboarding demo summary) that new messages must not be appended to.

  readOnlyLoadedThreadId: string | null;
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
  continueReadOnlyThreadInNewThread: (
    messageId: number,
    options?: Parameters<typeof sendMessage>[2],
  ) => Promise<void>;
  ensureReferenceCounterForRenderedContentId: (
    referenceId: ContentEntity["id"],
  ) => number;
  generateThreadId: () => string;
  getCurrentPageThreadHistoryContentId: () => string | undefined;
  getEditorCacheId: (id: string) => string;
  getLiveGlobalState: () => AIChatGlobalState;
  handleSendMessageError: (error: unknown, context?: string) => void;
  insufficientCreditsDisplayMessage: () => string;
  isDebugAskAIEnabled: () => boolean;
  liveViewSource: () => AIChatViewSourceSnapshot;
  normalizeRuntimeReferenceId: (
    referenceId: ContentEntity["id"],
  ) => ContentEntity["id"];
  refreshProviderConnectionsAfterAuthFailure: () => Promise<void>;
  resetComposerInstantExecute: (editorId?: string) => void;
  resolveContentEntityByAnyId: (
    id: string,
    contentEntities?: { [contentId: string]: CachedContentEntity },
  ) => ContentEntity | undefined;
  runAgentChat: (
    session: ActiveChatStreamSession,
    request: AIChatStreamRequest,
    callbacks: {
      onExecutionAccepted?: (execution: AiExecution) => Promise<void>;
      onEvent: (event: AIChatStreamEvent) => void;
    },
  ) => Promise<void>;
  selectedModelSelection: () => AIModelSelection;
  selectedSpeed: () => "fast" | "standard";
  selectedThinkingLevel: () => AIThinkingLevel;
  sendNextQueuedFollowUpMessage: () => Promise<void>;
  setEditMode: (messageId: string, mode: "edit" | "view") => void;
  syncAgentActivityClock: (
    agentChat: AgentChatState,
    isStreaming?: boolean,
  ) => void;
  waitForInitialization: () => Promise<void>;
}

import type { JSONContent } from "@tiptap/core";
import type { AIChatSelectedModel } from "@app/common/features/ai-chat/types";
import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/page-interactions/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { LatestRequest } from "@/features/cancellation/latest-request";
import type {
  AIThinkingLevel,
  PromptTemplateModel,
} from "@app/common/features/prompt-templates/storage/types";
import type { SteeredMessage } from "./steered-messages";
import type { AIModelSelection } from "@app/common/features/entitlements/ai-billing";
import type { AgentChatState } from "../utils/agent-chat-state";
import type { AgentRunStreamMessage } from "@app/common/features/agent-runs/types";
import type {
  AIChatGlobalState,
  AIChatLogicIdentityDependencies,
  AIChatLogicProps,
  AIChatPlugins,
  AIChatState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import type { CachedContentEntity } from "@/features/global-ui-state/types";
import type { AIChatSettings } from "../utils/ai-chat-settings";
import type { sendMessage } from "./ai-chat-send-message";
import type { ActiveChatStreamSession } from "./chat-stream-lifecycle";
import type { TaskName } from "@app/common/features/core/logic/logic";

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
  lastAuthFailureProvider:
    | "codex"
    | "claude"
    | "grok"
    | "muse"
    | "kimi"
    | "qwen"
    | "openrouter"
    | null;
  providerApprovalExecutionIds: Map<string, string>;
  modelPreferenceUpdateId: number;
  availableModelsRequest: LatestRequest;
  /** The thread draft kept aside while the composer edits a queued follow-up. */

  queuedFollowUpEditStash: JSONContent | null;
  threadRequest: LatestRequest;
  messageEditSnapshots: Map<string, JSONContent>;
  sharedThreadLinksRequest: LatestRequest;
}

/**
 * What the AI chat Logic gives to its operation functions. Each operation
 * module types its context as the members that it uses.
 */
export interface AIChatOperationContext {
  deps: AIChatLogicIdentityDependencies;
  fields: AIChatLogicFields;
  plugins: AIChatPlugins;
  getState: () => Readonly<AIChatState>;
  setState: (updates: Partial<AIChatState>) => void;
  getInputs: () => AIChatLogicProps;
  getSignal: () => AbortSignal;
  executeTask: (
    name: TaskName<AIChatState>,
    task: () => Promise<void>,
  ) => Promise<void>;
  addSteeredMessage: (
    assistantMessageId: string,
    message: SteeredMessage,
  ) => void;
  aiChatSettings: () => AIChatSettings;
  applyAgentStreamMessage: (message: AgentRunStreamMessage) => void;
  cacheContentEntities: (entities: ContentEntity[]) => void;
  completeAgentActivity: (
    agentChat: AgentChatState,
    nowMs: number,
  ) => AgentChatState;
  continueReadOnlyThreadInNewThread: (
    messageId: number,
    options?: Parameters<typeof sendMessage>[2],
  ) => Promise<void>;
  defaultChatModel: () => PromptTemplateModel | null;
  ensureCurrentPageReferenceTitleInCache: (contentId: string) => void;
  ensureReferenceCounterForRenderedContentId: (
    referenceId: ContentEntity["id"],
  ) => number;
  generateThreadId: () => string;
  getCurrentPageContentId: () => string | undefined;
  getCurrentPageThreadHistoryContentId: () => string | undefined;
  getEditorCacheId: (id: string) => string;
  getLiveGlobalState: () => AIChatGlobalState;
  getMessageContentForCopy: (
    message: ChatMessageEntity,
  ) => string | JSONContent;
  getSendableChatModelId: () => string;
  handleSendMessageError: (error: unknown, context?: string) => void;
  hasExplicitChatModelSelection: () => boolean;
  hasValidOpenRouterApiKey: () => boolean;
  insufficientCreditsDisplayMessage: () => string;
  isDebugAskAIEnabled: () => boolean;
  liveViewSource: () => AIChatViewSourceSnapshot;
  loadOpenRouterFavoriteModelDetails: () => Promise<void>;
  loadSelectedModelMetadata: (additionalModelIds?: string[]) => Promise<void>;
  normalizeRuntimeReferenceId: (
    referenceId: ContentEntity["id"],
  ) => ContentEntity["id"];
  openRouterApiKey: () => string;
  openRouterSelectedModelIds: () => string[];
  openRouterSelectedModels: () => AIChatSelectedModel[];
  resetComposerInstantExecute: (editorId?: string) => void;
  resolveContentEntityByAnyId: (
    id: string,
    contentEntities?: { [contentId: string]: CachedContentEntity },
  ) => ContentEntity | undefined;
  selectedModelSelection: () => AIModelSelection;
  selectedModels: () => AIChatSelectedModel[];
  selectedSpeed: () => "fast" | "standard";
  selectedThinkingLevel: () => AIThinkingLevel;
  sendNextQueuedFollowUpMessage: () => Promise<void>;
  setEditMode: (messageId: string, mode: "edit" | "view") => void;
  syncAgentActivityClock: (
    agentChat: AgentChatState,
    isStreaming?: boolean,
  ) => void;
  unavailableChatModelMessage: () => string;
  waitForInitialization: () => Promise<void>;
}

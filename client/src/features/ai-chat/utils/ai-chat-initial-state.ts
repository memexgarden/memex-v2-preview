import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/ai-chat/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { isAskAIGlobalDebugOverrideEnabled } from "../ui/debug";
import {
  createInitialAgentChatState,
  getAgentChatState,
} from "./agent-chat-state";
import { EMPTY_DOC } from "../ui/chat-content-helpers";
import type {
  AIChatAuthGateState,
  AIChatLogicIdentityDependencies,
  AIChatLogicProps,
  AIChatState,
} from "../ui/ai-chat-logic-types";

export function deriveAIChatAuthGateState(params?: {
  user?: unknown;
  hasAuthSession?: boolean | null;
}): AIChatAuthGateState {
  if (params?.user != null || params?.hasAuthSession === true) {
    return "allowed";
  }

  if (params?.hasAuthSession === false) {
    return "blocked";
  }

  return "loading";
}

export function createInitialAIChatState(
  deps: AIChatLogicIdentityDependencies & { initialInputs: AIChatLogicProps },
): AIChatState {
  const props = deps.initialInputs;
  const initialEmptyMessage: ChatMessageEntity = {
    id: 1,
    content: EMPTY_DOC,
  };
  const messages = [initialEmptyMessage];
  const hasBootstrappedProviderConnection = (
    deps.globalLogic.plugins.settings.state.settings?.aiChat.config
      .aiProviderConnections ??
    SETTINGS_CONFIG.aiChat.config.aiProviderConnections
  ).some((connection) => connection.status === "connected");
  return {
    initializeState: "pristine",
    initializeError: null,
    deleteThreadState: "pristine",
    deleteThreadError: null,
    shareCreationState: "pristine",
    shareCreationError: null,
    sharedThreadLinksLoadState: "success",
    sharedThreadLinksLoadError: null,
    debugAskAIEnabled: isAskAIGlobalDebugOverrideEnabled(),
    loadState: "pristine",
    sendMessageError: null,
    hasStopFailed: false,
    threadLoadState: "pristine",
    threadLoadError: null,
    streamingStage: null,
    referencePersistenceState: "pristine",
    referencePersistenceLastError: null,
    referencePersistenceStats: null,
    transcribingPostVideoPreparationId: null,
    threadId: props.agentSessionId,
    threadTimelineKey: props.agentSessionId ?? "new-thread:0",
    loadingThreadId: undefined,
    draftEditorGeneration: 0,
    messages,
    referenceCounter: 1,
    mode: "fast",
    isStreaming: false,
    queuedFollowUpMessages: [],
    steeringQueuedFollowUpId: null,
    editingQueuedFollowUpId: null,
    showAllQueuedFollowUps: false,
    activeRunSupportsSteering: false,
    streamingMarkdown: null,
    streamingReasoning: null,
    reasoningByMessageId: {},
    steeredMessagesByMessageId: {},
    activeMessageId: null,
    inputContent: EMPTY_DOC,
    showThreadHistory: false,
    isThreadHistorySidebarOpen: !props.readOnly,
    threadHistorySidebarMode: "locked",
    threadHistorySidebarAvailableWidth: 0,
    threadComposerOverlayHeight: 0,
    threadHistoryMenu: null,
    threads: [],
    deletingThreadId: undefined,
    editModes: { 1: "edit" },
    isSearchOpen: { 1: false },
    isTagPickerOpen: { 1: false },
    isCopyMenuOpen: { 1: false },
    existingReferenceIds: [],
    missingReferenceIds: [],
    referenceMap: {},
    isModelPickerOpen: false,
    isModelAccessSetupOpen: false,
    pendingModelAccessSelectionId: null,
    availableModelsLoadState: "pristine",
    availableModels: [],
    availableModelsLoadError: null,
    providerRuntimeModelsLoadState: "pristine",
    providerRuntimeModels: [],
    providerRuntimeConnections: [],
    providerRuntimeModelsByConnectionId: {},
    providerRuntimeModelsLoadError: null,
    providerRuntimeConnectionState: hasBootstrappedProviderConnection
      ? "configured"
      : "unknown",
    modelSearchQuery: "",
    showOnlyFreeModels: false,
    openRouterKeyDraft: "",
    openRouterKeySaveState: "pristine",
    openRouterKeySaveError: null,
    openRouterKeyMutationResult: null,
    openRouterKeyOptimisticStatus: null,
    savingModelIds: [],
    modelPreferenceError: null,
    responseNotesByMessageId: {},
    targetMessageId: undefined,
    authGateState: deriveAIChatAuthGateState(deps.globalLogic.state),
    ...getAgentChatState(createInitialAgentChatState()),
    agentActivityNowMs: Date.now(),
    isAgentActivityHistoryExpanded: false,
    expandedAgentActivitySectionIds: {},
    approvalActionSelections: {},
    decidingApprovalIds: {},
    threadRuntime: undefined,
    isHistoryOnlyThread: false,
    providerConversationRevision: undefined,
    selectedModelSource: undefined,
    openRouterRuntimeModelId: undefined,
    providerRuntimeConnectionId: undefined,
    providerRuntimeModelId: undefined,
    composerUiByEditorId: {},
    highlightedMessageId: null,
    isShareDropdownOpen: false,
    shareUrl: undefined,
    sharedThreadLinks: [],
    readyInitialComposerEditorIds: [],
  };
}

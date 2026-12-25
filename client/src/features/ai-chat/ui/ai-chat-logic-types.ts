import type { BuildReferenceRuntime } from "@/features/editor/types";
import type { JSONContent } from "@tiptap/core";
import type {
  AIChatModelSpeed,
  OpenRouterApiKeyStatus,
  OpenRouterModelSummary,
  LegacyChatMessageEntity as ChatMessageEntity,
} from "@app/common/features/ai-chat/types";
import type { ChatThread } from "@app/common/features/ai-chat/storage/types";
import {
  AnnotationEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { AIChatModelSource } from "@app/common/features/users/types";
import type { SteeredMessage } from "./steered-messages";
import type { AgentChatState } from "../utils/agent-chat-state";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import type { ProviderRuntimeConnectionSummary } from "./model-selection";
import type { ReferencePersistenceStats } from "./ai-chat-composer-types";
import type { AIChatSettings } from "../utils/ai-chat-settings";
import type { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog";
import type {
  CreateEditorVoiceInputs,
  EditorVoiceInputCollectionPluginInterface,
} from "@/features/voice-input/types";
import type { ThreadHistoryPlugin } from "./thread-history-plugin";

export interface AIChatState extends AgentChatState {
  initializeState: TaskState;
  initializeError: string | null;
  deleteThreadState: TaskState;
  deleteThreadError: string | null;
  shareCreationState: TaskState;
  shareCreationError: string | null;
  sharedThreadLinksLoadState: TaskState;
  sharedThreadLinksLoadError: string | null;
  debugAskAIEnabled: boolean;
  loadState: TaskState;
  sendMessageError: string | null;
  /** The server refused the last Stop, so the reply goes on. */
  hasStopFailed: boolean;
  threadLoadState: TaskState;
  threadLoadError: string | null;
  streamingStage: "gathering-context" | "getting-answers" | null;
  referencePersistenceState: TaskState;
  referencePersistenceLastError: string | null;
  referencePersistenceStats: ReferencePersistenceStats | null;
  transcribingPostVideoPreparationId: string | null;
  threadId?: string;
  /**
   * Identifies the thread the timeline shows. It changes when another
   * thread loads or a new chat starts, not when a new chat's first send
   * gives it an id, so the timeline keeps its rows through that send.
   */
  threadTimelineKey: string;
  providerConversationRevision?: number;
  contentId?: string;
  loadingThreadId?: string;
  draftEditorGeneration: number;
  messages: ChatMessageEntity[];
  mode: "fast" | "deep";
  isStreaming: boolean;
  queuedFollowUpMessages: QueuedFollowUpMessage[];
  steeringQueuedFollowUpId: string | null;
  editingQueuedFollowUpId: string | null;
  /** A long queue shows its first messages until this is set. */
  showAllQueuedFollowUps: boolean;
  /** The running provider execution can take a message mid-reply. */
  activeRunSupportsSteering: boolean;
  streamingMarkdown: string | null;
  /** Reasoning the provider exposed for the reply that is streaming. */
  streamingReasoning: string | null;
  /** Exposed reasoning of finished assistant messages, by view message id. */
  reasoningByMessageId: Record<string, string>;
  /** Messages sent into a running reply (steers), by view message id of that reply. */
  steeredMessagesByMessageId: Record<string, SteeredMessage[]>;
  referenceCounter: number;
  activeMessageId: string | null;
  inputContent: JSONContent | null;
  showThreadHistory: boolean;
  isThreadHistorySidebarOpen: boolean;
  threadHistorySidebarMode: "locked" | "overlay";
  threadHistorySidebarAvailableWidth: number;
  /** Height of the composer that floats over the end of the thread timeline. */
  threadComposerOverlayHeight: number;
  /** The chat history row whose actions menu is open, and its anchor. */
  threadHistoryMenu: { threadId: string; target: HTMLElement } | null;
  threads: ChatThread[];
  deletingThreadId?: string;
  editModes: Record<string, "edit" | "view">;
  isSearchOpen: Record<string, boolean>;
  isTagPickerOpen: Record<string, boolean>;
  isCopyMenuOpen: Record<string, boolean>;
  existingReferenceIds: ContentEntity["id"][];
  missingReferenceIds: ContentEntity["id"][];
  referenceMap: Record<ContentEntity["id"], number>;
  isModelPickerOpen: boolean;
  isModelAccessSetupOpen: boolean;
  pendingModelAccessSelectionId: string | null;
  availableModelsLoadState: TaskState;
  availableModels: OpenRouterModelSummary[];
  availableModelsLoadError: string | null;
  providerRuntimeModelsLoadState: TaskState;
  providerRuntimeModels: AiRuntimeModel[];
  providerRuntimeConnections: ProviderRuntimeConnectionSummary[];
  providerRuntimeModelsByConnectionId: Record<string, AiRuntimeModel[]>;
  providerRuntimeModelsLoadError: string | null;
  providerRuntimeConnectionState: "unknown" | "unconfigured" | "configured";
  modelSearchQuery: string;
  showOnlyFreeModels: boolean;
  openRouterKeyDraft: string;
  openRouterKeySaveState: TaskState;
  openRouterKeySaveError: string | null;
  openRouterKeyMutationResult: "saved" | "removed" | null;
  openRouterKeyOptimisticStatus: OpenRouterApiKeyStatus | null;
  savingModelIds: string[];
  /** Favourites, speed and web results shown before their settings write finishes. */
  favoriteModelIdsOverride?: string[];
  selectedSpeedOverride?: AIChatModelSpeed;
  includeWebResultsOverride?: boolean;
  /** A failed favourite or speed change, shown in the model picker. */
  modelPreferenceError: string | null;
  responseNotesByMessageId: Record<
    string,
    { noteId: AnnotationEntity["id"]; targetContentId: ContentEntity["id"] }
  >;
  targetMessageId?: number;
  authGateState: AIChatAuthGateState;
  agentActivityNowMs: number;
  isAgentActivityHistoryExpanded: boolean;
  expandedAgentActivitySectionIds: Record<string, boolean>;
  approvalActionSelections: Record<string, string[]>;
  decidingApprovalIds: Record<string, boolean>;
  threadRuntime?: "provider";
  isHistoryOnlyThread: boolean;
  selectedModelSource?: AIChatModelSource;
  openRouterRuntimeModelId?: string | null;
  providerRuntimeConnectionId?: string;
  providerRuntimeModelId?: string;
  /** The provider runtime's chat task selection, used while no model is explicitly picked. Kept across thread switches. */
  defaultChatSelection?: {
    connectionId: string;
    modelId: string | null;
  } | null;
  defaultChatSelectionError?: string | null;
  composerUiByEditorId: Record<string, AIChatComposerUiState>;
  highlightedMessageId: number | null;
  isShareDropdownOpen: boolean;
  /** The share button the open share dropdown is anchored to. */
  shareAnchorElement?: HTMLButtonElement | null;
  shareUrl?: string;
  sharedThreadLinks: import("@app/common/features/sharing/types").SharedLibraryEntryLinkListItem[];
  readyInitialComposerEditorIds: string[];
}

export interface AIChatComposerUiState {
  isModelDropdownOpen: boolean;
  isOpenRouterKeyManagerOpen: boolean;
  isInitialEditorDisplayReady: boolean;
  instantExecute: {
    confirmed: boolean;
    observedRunning: boolean;
    completed: boolean;
  };
}

export interface QueuedFollowUpMessage {
  id: string;
  content: JSONContent;
  prompt: string;
  preview: string;
}

export type AIChatAuthGateState = "loading" | "allowed" | "blocked";

export interface AIChatDependencies extends ExtUIContextType {
  displayContext?: "overlay-select" | "sidebar" | "dashboard";
  controlledThreadHistorySidebarIsOpen?: boolean;
  disableThreadBootstrap?: boolean;
  requireProviderConnection?: boolean;
  readOnly?: boolean;
  agentSessionId?: string;
  sharedThreadEntities?: ContentEntity[] | null;
  onAgentSessionChange?: (sessionId: string | undefined) => void;
  onMainContentScrolledChange?: (isScrolled: boolean) => void;
}

export type AIChatLogicIdentityDependencies = Pick<
  AIChatDependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
> & {
  /** Makes the voice inputs of the composers with the Logic. */
  createVoiceInputs: CreateEditorVoiceInputs;
};

export type AIChatGlobalState = AIChatDependencies["globalState"];

/**
 * The global values the Logic reacts to come in as narrow inputs. Everything
 * else is read live from `globalLogic.state`.
 */
export type AIChatLogicProps = Omit<
  AIChatDependencies,
  keyof AIChatLogicIdentityDependencies | "globalState"
> & {
  hasUser: boolean;
  hasAuthSession: AIChatGlobalState["hasAuthSession"];
  /** The editor's resolver of a reference in an answer. */
  buildReferenceRuntime: BuildReferenceRuntime;
};

type AIChatStoredSettings = NonNullable<
  AIChatDependencies["globalLogic"]["plugins"]["settings"]["state"]["settings"]
>["aiChat"];

export type AIChatViewSource = {
  state: Readonly<AIChatState>;
  storedAiChatSettings: AIChatStoredSettings | undefined;
  userEntitlements:
    NonNullable<AIChatGlobalState["user"]>["entitlements"] | undefined;
};

export type AIChatViewSourceSnapshot = {
  state: Readonly<AIChatState>;
  aiChatSettings: AIChatSettings;
  userEntitlements:
    NonNullable<AIChatGlobalState["user"]>["entitlements"] | undefined;
};

/** The plugins of the AI chat Logic. */
export type AIChatPlugins = {
  confirmation: ConfirmationDialogPlugin;
  voiceInputs: EditorVoiceInputCollectionPluginInterface;
  threadHistory: ThreadHistoryPlugin;
};

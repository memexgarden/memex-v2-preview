import type { Effect } from "effect";
import type { AIChatComposerEvent } from "../types";
import type { JSONContent } from "@tiptap/core";
import type { AIChatSelectedModel } from "@app/common/features/ai-chat/types";
import type { MemexEditorRef } from "@/features/editor/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type {
  AIThinkingLevel,
  PromptTemplateModel,
} from "@app/common/features/prompt-templates/storage/types";
import type { AIModelSelection } from "@app/common/features/entitlements/types";
import type { AIChatComposerProps } from "./ai-chat-composer-types";
import type {
  AIChatLogicIdentityDependencies,
  AIChatLogicProps,
  AIChatPlugins,
  AIChatState,
  AIChatViewSource,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import type { CachedContentEntity } from "@/features/global-ui-state/types";
import type { AIChatSettings } from "../utils/ai-chat-settings";
import type { sendMessage } from "./ai-chat-send-message";
import type { ActiveChatStreamSession } from "./chat-stream-lifecycle";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type {
  EventEmitter,
  EventListener,
} from "@app/common/features/core/events/event-emitter";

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
  defaultSelectionRequest: LatestRequest;
  /** The thread draft kept aside while the composer edits a queued follow-up. */

  queuedFollowUpEditStash: JSONContent | null;
  threadRequest: LatestRequest;
  /** Aborts when the chat opens another thread, changes account or closes. */
  threadReads: AbortSignal;
  messageEditSnapshots: Map<string, JSONContent>;
  sharedThreadLinksRequest: LatestRequest;
  agentActivityClock: number | null;
  composerRefs: Map<
    string,
    { editor: MemexEditorRef | null; latestContent?: JSONContent }
  >;
  composerProps: Map<string, AIChatComposerProps>;
  cancelConfirmOnceModelLoaded: (() => void) | null;
  chatSurfaceElement: HTMLDivElement | null;
  messageListElement: HTMLDivElement | null;
  unobserveChatSurfaceResize: (() => void) | undefined;
  threadComposerOverlayElement: HTMLDivElement | null;
  unobserveThreadComposerOverlayResize: (() => void) | undefined;
  highlightedMessageTimer: ReturnType<typeof setTimeout> | undefined;
  lastHighlightedMessageId: number | null;
  hasAnimatedVanillaChatEntry: boolean;
  previousLatestSentUserMessageId: number | null;
  initializePromise: Promise<void> | null;
}

/**
 * What the AI chat Logic gives to its operation functions. Each operation
 * function types its context as a Pick of the members that it reaches: the
 * members it reads, the members of the functions that it gives the context
 * to, and the members that the context callbacks it uses read.
 */
export interface AIChatOperationContext {
  deps: AIChatLogicIdentityDependencies;
  fields: AIChatLogicFields;
  plugins: AIChatPlugins;
  events: EventEmitter<AIChatComposerEvent>;
  getState: () => Readonly<AIChatState>;
  setState: (updates: Partial<AIChatState>) => void;
  getInputs: () => AIChatLogicProps;
  getSignal: () => AbortSignal;
  executeTask: (
    name: TaskName<AIChatState>,
    task: () => Promise<void> | Effect.Effect<void, unknown>,
  ) => Promise<void>;
  subscribe: (listener: () => void) => () => void;
  registerCleanup: (cleanup: () => void) => () => void;
  listen: <OtherEvent>(
    emitter: Pick<EventEmitter<OtherEvent>, "listen">,
    listener: EventListener<OtherEvent>,
  ) => () => void;
  aiChatSettings: () => AIChatSettings;
  continueReadOnlyThreadInNewThread: (
    messageId: number,
    options?: Parameters<typeof sendMessage>[2],
  ) => Effect.Effect<void, unknown>;
  defaultChatModel: () => PromptTemplateModel | null;
  generateThreadId: () => string;
  getEditorCacheId: (id: string) => string;
  getViewSource: (source: AIChatViewSource) => AIChatViewSourceSnapshot;
  handleSendMessageError: (error: unknown, context?: string) => void;
  hasValidOpenRouterApiKey: () => boolean;
  insufficientCreditsDisplayMessage: () => string;
  loadOpenRouterFavoriteModelDetails: (
    signal: AbortSignal,
  ) => Effect.Effect<void>;
  loadSelectedModelMetadata: (additionalModelIds?: string[]) => Promise<void>;
  openRouterApiKey: () => string;
  openRouterSelectedModelIds: () => string[];
  resolveContentEntityByAnyId: (
    id: string,
    contentEntities?: { [contentId: string]: CachedContentEntity },
  ) => ContentEntity | undefined;
  selectedModelSelection: () => AIModelSelection;
  selectedModels: () => AIChatSelectedModel[];
  selectedThinkingLevel: () => AIThinkingLevel;
  sendNextQueuedFollowUpMessage: () => Promise<void>;
  waitForInitialization: () => Promise<void>;
}

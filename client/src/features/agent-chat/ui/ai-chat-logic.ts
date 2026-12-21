import type { Effect } from 'effect'
import { resolveCurrentContentEntityWithFallback } from '../utils/current-page-reference'
import { Logic } from '@app/common/features/core/logic/logic'
import type { AIChatComposerEvent } from '../types'
import {
    getEntityLookupIds,
    getExternalReferenceCounters,
    resolveContentEntityByAnyId,
} from '../utils/reference-counters'
import {
    checkAISubscriptionSetupIfMissing,
    hasCachedConnectedAIProvider,
} from '@/features/ai-runtime/ui/provider-connection-required'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog'
import { resolveCatalogModel } from '@app/common/features/ai-runtime/model-catalog'
import { isOpenRouterKeyStatusConnection } from '@app/common/features/users/settings-storage'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { observeResize } from '@/features/core/logic/observe-resize'
import { extractHttpUrls } from '@/utils/extract-http-urls'
import { resolveOnboardingSummarizeSubstepId } from '@/features/onboarding/logic-plugin/registry'
import type { JSONContent } from '@tiptap/core'
import type {
    AIChatModelSpeed,
    AIChatSelectedModel,
    AIChatSelectedModelsMode,
    OpenRouterApiKeyStatus,
    OpenRouterMessage,
    OpenRouterModelSummary,
} from '@app/common/features/ai-chat/types'
import { filterOpenRouterModelsBySearchQuery } from '../utils/model-search'
import { getEffectiveAIChatSelectedModels } from '@app/common/features/ai-chat/utils/selected-models'
import { MarkdownStreamBuffer } from '../utils/markdown-stream-buffer'
import type { ChatThread } from '@app/common/features/ai-chat/storage/types'
import { ThreadHistoryLogic } from './thread-history-logic'
import type {
    ChatThreadEntity,
    LegacyChatMessageEntity as ChatMessageEntity,
} from '@app/common/features/page-interactions/types'
import { resolveCurrentContentEntity } from '@/features/global-ui-state/ui/base-logic'

import { MemexEditorRef } from '@/features/editor/ui'
import type { EditorConfirmEditOptions } from '@/features/dashboard/types'
import { emitErrorToContentScript } from '@/content-script/events'
import {
    AnnotationEntity,
    ContentEntity,
    PageEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import { getReferencedContentEntityUrl } from '@/utils/page-interactions'
import { extractReferencesFromTiptapJSON } from '@app/common/features/annotations/util/construct-annotation-storage-object'
import { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { ExtUIContextType, ExtUIEvent } from '@/ui-scripts/types'
import {
    SETTINGS_CONFIG,
    type AIChatModelSource,
} from '@app/common/features/users/types'
import type {
    AIThinkingLevel,
    PromptTemplate,
    PromptTemplateModel,
} from '@app/common/features/prompt-templates/storage/types'
import { getPromptTemplateContent } from '@app/common/features/prompt-templates/utils'
import type { SearchChunkContext } from '@app/common/features/cloud-functions/services/types'
import {
    extractStoredReferenceIds,
    replacePromptReferencesWithStoredTokens,
    replaceStoredTokensWithPromptReferences,
} from '@app/common/features/ai-chat/utils/reference-tokens'
import { convertMarkdownToEditorContent } from '../utils/markdown-to-editor-content'
import {
    createAgentChatStateFromThread,
    createChatThreadViewMessages,
} from '../utils/chat-thread-message-view'
import { extractAssistantReasoningByMessageId } from './assistant-reasoning'
import {
    extractSteeredMessagesByMessageId,
    type SteeredMessage,
} from './steered-messages'
import {
    copyEditorContent,
    type EditorCopyFormat,
} from '@/features/editor-copy/serialization'
import { buildReferenceRuntime } from '@/features/editor/reference-utils'
import type {
    AIChatStreamRequest,
    AIChatStreamEvent,
    AgentChatBackgroundEvent,
} from '../background/types'
import type { RpcEvent } from '@/features/web-extension-rpc/types'
import { normalizeCurrentPageTitle } from '@/utils/current-page-title'
import { getAiChatEditorId } from '@/features/shared-composer/types'
import { buildSharedAskPath } from '@app/common/features/sharing/shared-link-url'
import { getMemexUrl } from '@/utils/memex-url-utils'
import { copyTextToClipboard } from '@/utils/clipboard'
import { getMessageMarkdown } from './timeline/message-text'
import type { SharedLibraryEntryLinkListItem } from '@app/common/features/sharing/types'
import { withLocalReferenceDisplayTitleFallback } from '@/utils/reference-display-title'
import { isAskAIGlobalDebugOverrideEnabled } from './debug'
import {
    AGENT_CHAT_DEFAULT_MODEL_ID,
    AI_CHAT_AUTO_MODEL_ID,
    AI_CHAT_AUTO_MODEL_LABEL,
    AI_CHAT_RESPONSE_VOICE_INSTRUCTIONS,
} from '@app/common/features/ai-chat/constants'
import { type AIModelSelection } from '@app/common/features/entitlements/ai-billing'
import { hasActiveAiChatSubscription } from '@app/common/features/entitlements/ai-chat-access'
import {
    MEMEX_AI_CHAT_BEHAVIOR_INSTRUCTIONS,
    MEMEX_AI_CHAT_BEHAVIOR_PROFILE_VERSION,
} from '@/features/agent-runs/behavior-instructions'
import {
    applyAgentRunStreamMessage,
    createInitialAgentChatState,
    type AgentChatState,
} from '../utils/agent-chat-state'
import type {
    AgentRunApproval,
    AgentRunEvent,
    AgentRunStreamMessage,
} from '@app/common/features/agent-runs/types'
import type {
    AgentSource,
    AgentSourceAnnotation,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { createMemexSourcePackets } from '@app/common/features/ai-runtime/memex-source-packets'
import {
    AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
    AI_RUNTIME_PROVIDERS,
    toAgentRun,
    toAgentRunEvent,
    type AiExecution,
    type AiExecutionEvent,
    type AiProviderConnectionSummary,
    type AiRuntimeModel,
    type AiRuntimeProvider,
    type AiRuntimeSourcePacket,
} from '@app/common/features/ai-runtime'
import {
    EditorVoiceInputCollectionLogic,
    type EditorVoiceInputLogic,
    type EditorVoiceInputLogicProps,
} from '@/features/voice-input/ui/editor-voice-input/logic'
import {
    AI_CHAT_MODEL_PICKER_FAVORITES_ID,
    type AIChatModelPickerProvider,
    DISCONNECTED_CONNECTION_STATUS_TEXT,
    DISCONNECTED_CONNECTION_STATUSES,
    PROVIDER_RUNTIME_MODEL_PROVIDERS,
    buildProviderRuntimeModelSections,
    createOpenRouterModelSelectionValue,
    mapOpenRouterCatalogModel,
    createProviderRuntimeModelSelectionValue,
    mapProviderRuntimeModel,
    parseModelSelectionValue,
    persistsProviderRuntimeModels,
    PROVIDER_RUNTIME_LABELS,
    type ProviderRuntimeConnectionSummary,
} from './model-selection'
import {
    closeProviderIterator,
    consumeAsyncIterable,
    createChatStreamSession,
    disposeChatStreamSession,
    readStreamTermination,
    runViewerTask,
    type ActiveChatStreamSession,
} from './chat-stream-lifecycle'
import {
    EMPTY_DOC,
    normalizeResponseNoteReferenceBlocks,
    isEmptyJsonDoc,
    appendPromptTemplateToDraftContent,
    extractAssistantMarkdownForHydration,
    hasStoredMarkdownSyntax,
    isPlainTextEditorDocument,
    removeThreadWideFallbackReferenceBlock,
    rewriteContentIdsInEditorContent,
    rewriteStoredReferenceIdsInOpenRouterContent,
} from './chat-content-helpers'
import {
    INSUFFICIENT_CREDITS_ERROR_CODE,
    convertPromptTextToHtml,
    deriveReferenceMap,
    editorNodeHasStructuredReferences,
    ensureTrailingDraftMessage,
    escapeHtml,
    estimateOpenRouterMessageTokens,
    extractPlainTextFromEditorNode,
    getInitialReferenceCounter,
    getPromptTokenBudget,
    getRuntimeReferenceIdForEntity,
    getTextContent,
    hasMeaningfulEditorContent,
    initializeCopyMenuStates,
    initializeEditModes,
    initializeSearchStates,
    initializeTagPickerStates,
    isMemexCreditError as matchesMemexCreditError,
    isUserOpenRouterCreditError,
    resolveLoadedThreadReferences,
} from './chat-message-helpers'
import {
    prepareAgentReferenceContextEffect,
    type PreparedAgentReferenceContext,
} from './chat-unsaved-references'

type AIChatModelConfigUpdates = Partial<
    Pick<
        typeof SETTINGS_CONFIG.aiChat.config,
        'selectedModels' | 'selectedModelsMode' | 'selectedThinkingLevel'
    >
>

const AUTHENTICATION_REQUIRED_ERROR_CODE = 'authentication_required'
const INSUFFICIENT_CREDITS_DISPLAY_MESSAGE =
    'Connect your own AI provider or start a Memex subscription to use AI chat.'
const SUBSCRIBER_PREMIUM_MODEL_PROVIDER_MESSAGE =
    'Add your AI provider to use premium models.'
const USER_STOPPED_RESPONSE_MESSAGE = 'Response stopped'

export interface AIChatState extends AgentChatState {
    initializeState: TaskState
    initializeError: string | null
    deleteThreadState: TaskState
    deleteThreadError: string | null
    shareCreationState: TaskState
    shareCreationError: string | null
    sharedThreadLinksLoadState: TaskState
    sharedThreadLinksLoadError: string | null
    debugAskAIEnabled: boolean
    loadState: TaskState
    sendMessageError: string | null
    threadLoadState: TaskState
    threadLoadError: string | null
    streamingStage: 'gathering-context' | 'getting-answers' | null
    referencePersistenceState: TaskState
    referencePersistenceLastError: string | null
    referencePersistenceStats: ReferencePersistenceStats | null
    transcribingPostVideoPreparationId: string | null
    threadId?: string
    /**
     * Identifies the thread the timeline shows. It changes when another
     * thread loads or a new chat starts, not when a new chat's first send
     * gives it an id, so the timeline keeps its rows through that send.
     */
    threadTimelineKey: string
    providerConversationRevision?: number
    contentId?: string
    loadingThreadId?: string
    draftEditorGeneration: number
    messages: ChatMessageEntity[]
    mode: 'fast' | 'deep'
    isStreaming: boolean
    queuedFollowUpMessages: QueuedFollowUpMessage[]
    steeringQueuedFollowUpId: string | null
    editingQueuedFollowUpId: string | null
    /** A long queue shows its first messages until this is set. */
    showAllQueuedFollowUps: boolean
    /** The running provider execution can take a message mid-reply. */
    activeRunSupportsSteering: boolean
    streamingMarkdown: string | null
    /** Reasoning the provider exposed for the reply that is streaming. */
    streamingReasoning: string | null
    /** Exposed reasoning of finished assistant messages, by view message id. */
    reasoningByMessageId: Record<string, string>
    /** Messages sent into a running reply (steers), by view message id of that reply. */
    steeredMessagesByMessageId: Record<string, SteeredMessage[]>
    referenceCounter: number
    activeMessageId: string | null
    inputContent: JSONContent | null
    showThreadHistory: boolean
    isThreadHistorySidebarOpen: boolean
    threadHistorySidebarMode: 'locked' | 'overlay'
    threadHistorySidebarAvailableWidth: number
    /** Height of the composer that floats over the end of the thread timeline. */
    threadComposerOverlayHeight: number
    /** The chat history row whose actions menu is open, and its anchor. */
    threadHistoryMenu: { threadId: string; target: HTMLElement } | null
    threads: ChatThread[]
    deletingThreadId?: string
    editModes: Record<string, 'edit' | 'view'>
    isSearchOpen: Record<string, boolean>
    isTagPickerOpen: Record<string, boolean>
    isCopyMenuOpen: Record<string, boolean>
    existingReferenceIds: ContentEntity['id'][]
    missingReferenceIds: ContentEntity['id'][]
    referenceMap: Record<ContentEntity['id'], number>
    isModelPickerOpen: boolean
    isModelAccessSetupOpen: boolean
    pendingModelAccessSelectionId: string | null
    availableModelsLoadState: TaskState
    availableModels: OpenRouterModelSummary[]
    availableModelsLoadError: string | null
    providerRuntimeModelsLoadState: TaskState
    providerRuntimeModels: AiRuntimeModel[]
    providerRuntimeConnections: ProviderRuntimeConnectionSummary[]
    providerRuntimeModelsByConnectionId: Record<string, AiRuntimeModel[]>
    providerRuntimeModelsLoadError: string | null
    providerRuntimeConnectionState: 'unknown' | 'unconfigured' | 'configured'
    modelSearchQuery: string
    showOnlyFreeModels: boolean
    openRouterKeyDraft: string
    openRouterKeySaveState: TaskState
    openRouterKeySaveError: string | null
    openRouterKeyMutationResult: 'saved' | 'removed' | null
    openRouterKeyOptimisticStatus: OpenRouterApiKeyStatus | null
    savingModelIds: string[]
    /** Favourites, speed and web results shown before their settings write finishes. */
    favoriteModelIdsOverride?: string[]
    selectedSpeedOverride?: AIChatModelSpeed
    includeWebResultsOverride?: boolean
    /** A failed favourite or speed change, shown in the model picker. */
    modelPreferenceError: string | null
    responseNotesByMessageId: Record<
        string,
        { noteId: AnnotationEntity['id']; targetContentId: ContentEntity['id'] }
    >
    targetMessageId?: number
    authGateState: AIChatAuthGateState
    agentActivityNowMs: number
    isAgentActivityHistoryExpanded: boolean
    expandedAgentActivitySectionIds: Record<string, boolean>
    approvalActionSelections: Record<string, string[]>
    decidingApprovalIds: Record<string, boolean>
    threadRuntime?: 'provider'
    isHistoryOnlyThread: boolean
    selectedModelSource?: AIChatModelSource
    openRouterRuntimeModelId?: string | null
    providerRuntimeConnectionId?: string
    providerRuntimeModelId?: string
    /** The provider runtime's chat task selection, used while no model is explicitly picked. Kept across thread switches. */
    defaultChatSelection?: {
        connectionId: string
        modelId: string | null
    } | null
    defaultChatSelectionError?: string | null
    composerUiByEditorId: Record<string, AIChatComposerUiState>
    highlightedMessageId: number | null
    isShareDropdownOpen: boolean
    /** The share button the open share dropdown is anchored to. */
    shareAnchorElement?: HTMLButtonElement | null
    shareUrl?: string
    sharedThreadLinks: import('@app/common/features/sharing/types').SharedLibraryEntryLinkListItem[]
    readyInitialComposerEditorIds: string[]
}

export function getAgentChatState(
    state: Readonly<AgentChatState>,
): AgentChatState {
    return {
        run: state.run,
        activityStartedAt: state.activityStartedAt,
        activityCompletedAt: state.activityCompletedAt,
        connectionStatus: state.connectionStatus,
        events: state.events,
        timeline: state.timeline,
        assistantText: state.assistantText,
        assistantTextByRunId: state.assistantTextByRunId,
        seenEventIds: state.seenEventIds,
        lastEventIndexByRunId: state.lastEventIndexByRunId,
        lastEventIndex: state.lastEventIndex,
        sessionStreamCursor: state.sessionStreamCursor,
        pendingApprovals: state.pendingApprovals,
        artifacts: state.artifacts,
        resolvedReferencesById: state.resolvedReferencesById,
        error: state.error,
    }
}

export interface AIChatComposerUiState {
    isModelDropdownOpen: boolean
    isOpenRouterKeyManagerOpen: boolean
    isInitialEditorDisplayReady: boolean
    instantExecute: {
        confirmed: boolean
        observedRunning: boolean
        completed: boolean
    }
}

export interface QueuedFollowUpMessage {
    id: string
    content: JSONContent
    prompt: string
    preview: string
}

const EVERYTHING_MEMEX_SEARCH_LIMIT = 10
const MAX_PAGE_REFERENCE_SELECTORS = 24
const THREAD_TITLE_MAX_INPUT_LENGTH = 1200
const THREAD_TITLE_MAX_REFERENCE_SUMMARIES = 4
const THREAD_TITLE_MAX_SUMMARY_TEXT_LENGTH = 140
const THREAD_TITLE_REFERENCE_INSTRUCTION =
    'In the following messages are the references I want you utilise and reference back in your responses:'
export type AIChatAuthGateState = 'loading' | 'allowed' | 'blocked'

export function deriveAIChatAuthGateState(params?: {
    user?: unknown
    hasAuthSession?: boolean | null
}): AIChatAuthGateState {
    if (params?.user != null || params?.hasAuthSession === true) {
        return 'allowed'
    }

    if (params?.hasAuthSession === false) {
        return 'blocked'
    }

    return 'loading'
}

export interface AIChatDependencies extends ExtUIContextType {
    displayContext?: 'overlay-select' | 'sidebar' | 'dashboard'
    controlledThreadHistorySidebarIsOpen?: boolean
    disableThreadBootstrap?: boolean
    requireProviderConnection?: boolean
    readOnly?: boolean
    agentSessionId?: string
    sharedThreadEntities?: ContentEntity[] | null
    onAgentSessionChange?: (sessionId: string | undefined) => void
    onMainContentScrolledChange?: (isScrolled: boolean) => void
}

import type {
    AIChatComposerProps,
    AIChatReferenceRequest,
    ReferencePersistenceResult,
    ReferencePersistenceStats,
} from './ai-chat-composer-types'

export type { AIChatComposerProps, AIChatReferenceRequest }

export type AIChatLogicIdentityDependencies = Pick<
    AIChatDependencies,
    'services' | 'globalLogic' | 'bgModules' | 'storage'
>
type AIChatGlobalState = AIChatDependencies['globalState']

/**
 * The global values the Logic reacts to come in as narrow inputs. Everything
 * else is read live from `globalLogic.state`.
 */
export type AIChatLogicProps = Omit<
    AIChatDependencies,
    keyof AIChatLogicIdentityDependencies | 'globalState'
> & {
    hasUser: boolean
    hasAuthSession: AIChatGlobalState['hasAuthSession']
}

type AIChatStoredSettings = NonNullable<
    AIChatDependencies['globalLogic']['plugins']['settings']['state']['settings']
>['aiChat']

export type AIChatViewSource = {
    state: Readonly<AIChatState>
    storedAiChatSettings: AIChatStoredSettings | undefined
    userEntitlements:
        | NonNullable<AIChatGlobalState['user']>['entitlements']
        | undefined
}

export type AIChatViewSourceSnapshot = {
    state: Readonly<AIChatState>
    aiChatSettings: ReturnType<AIChatLogic['getAiChatSettingsFor']>
    userEntitlements:
        | NonNullable<AIChatGlobalState['user']>['entitlements']
        | undefined
}

export class AIChatLogic extends Logic<
    AIChatLogicIdentityDependencies & { initialInputs: AIChatLogicProps },
    AIChatState,
    AIChatComposerEvent,
    {
        confirmation: ConfirmationDialogLogic
        voiceInputs: EditorVoiceInputCollectionLogic
        threadHistory: ThreadHistoryLogic
    }
> {
    static readonly usesProviderNativeModelSelector: boolean = true
    static readonly canChangeSelectedModel: boolean = true

    private initializePromise: Promise<void> | null = null
    private latestStreamRequestId = 0
    private modelPreferenceUpdateId = 0
    private activeStreamSession: ActiveChatStreamSession | null = null
    private stoppingStreamSession: ActiveChatStreamSession | null = null
    private requestOwner = this.signal
    private threadRequest = new LatestRequest(this.requestOwner)
    // Thread owned by another user (e.g. the onboarding demo summary) that new messages must not be appended to.
    private readOnlyLoadedThreadId: string | null = null
    private availableModelsRequest = new LatestRequest(this.requestOwner)
    private sharedThreadLinksRequest = new LatestRequest(this.requestOwner)
    private cancelConfirmOnceModelLoaded: (() => void) | null = null
    private agentActivityClock: ReturnType<
        typeof requestAnimationFrame
    > | null = null
    private readonly providerApprovalExecutionIds = new Map<string, string>()
    private activeProviderExecutionId?: string
    /** The thread draft kept aside while the composer edits a queued follow-up. */
    private queuedFollowUpEditStash: JSONContent | null = null
    private lastAuthFailureProvider: AiRuntimeProvider | null = null
    private readonly composerRefs = new Map<
        string,
        {
            editor: MemexEditorRef | null
            latestContent?: JSONContent
        }
    >()
    private readonly composerProps = new Map<string, AIChatComposerProps>()
    private readonly messageEditSnapshots = new Map<string, JSONContent>()
    private chatSurfaceElement: HTMLDivElement | null = null
    private messageListElement: HTMLDivElement | null = null
    readonly shareButtonMutableRef: { current: HTMLButtonElement | null } = {
        current: null,
    }
    private unobserveChatSurfaceResize?: () => void
    private threadComposerOverlayElement: HTMLDivElement | null = null
    private unobserveThreadComposerOverlayResize?: () => void
    private highlightedMessageTimer?: ReturnType<typeof setTimeout>
    private lastHighlightedMessageId: number | null = null
    private hasAnimatedVanillaChatEntry = false
    private previousLatestSentUserMessageId: number | null = null
    private previousExternalHistorySidebarHoverOpenRequestKey?: number
    private previousExternalHistorySidebarToggleRequestKey?: number

    protected onInputsChange(previous: AIChatLogicProps): void {
        this.applyChatInputs(previous)
    }

    private applyChatInputs(previous: AIChatLogicProps): void {
        this.syncAuthGateFromGlobalState({
            user: this.currentInputs.hasUser ? true : null,
            hasAuthSession: this.currentInputs.hasAuthSession,
        })
        if (
            this.currentInputs.controlledThreadHistorySidebarIsOpen === true &&
            previous.controlledThreadHistorySidebarIsOpen !== true
        ) {
            this.fetchAllThreads()
        }
        if (
            this.currentInputs.sharedThreadEntities?.length &&
            this.currentInputs.sharedThreadEntities !==
                previous.sharedThreadEntities
        ) {
            void this.syncSharedThreadEntities({
                entities: this.currentInputs.sharedThreadEntities,
                readOnly: this.currentInputs.readOnly === true,
            })
        }
    }

    private getComposerRefs(editorId: string) {
        let refs = this.composerRefs.get(editorId)
        if (!refs) {
            refs = {
                editor: null,
            }
            this.composerRefs.set(editorId, refs)
        }
        return refs
    }

    private getDefaultComposerUiState(): AIChatComposerUiState {
        return {
            isModelDropdownOpen: false,
            isOpenRouterKeyManagerOpen: false,
            isInitialEditorDisplayReady: false,
            instantExecute: {
                confirmed: false,
                observedRunning: false,
                completed: false,
            },
        }
    }

    getComposerUiState(
        editorId: string,
        state = this.state,
    ): AIChatComposerUiState {
        return (
            state.composerUiByEditorId[editorId] ??
            this.getDefaultComposerUiState()
        )
    }

    private setComposerUiState(
        editorId: string,
        updates: Partial<AIChatComposerUiState>,
    ): void {
        const current = this.getComposerUiState(editorId)
        this.setState({
            composerUiByEditorId: {
                ...this.state.composerUiByEditorId,
                [editorId]: { ...current, ...updates },
            },
        })
        if (
            !current.isOpenRouterKeyManagerOpen &&
            this.state.composerUiByEditorId[editorId]
                ?.isOpenRouterKeyManagerOpen
        ) {
            this.events.emitDetached({
                type: 'openRouterKeyManagerOpened',
                editorId,
            })
        }
    }

    private resetComposerInstantExecute(editorId?: string): void {
        const entries = this.state.composerUiByEditorId
        if (editorId != null) {
            const current = entries[editorId]
            if (!current?.instantExecute.confirmed) return
            this.setComposerUiState(editorId, {
                instantExecute: {
                    confirmed: false,
                    observedRunning: false,
                    completed: false,
                },
            })
            return
        }
        let changed = false
        const next: Record<string, AIChatComposerUiState> = {}
        for (const [key, value] of Object.entries(entries)) {
            if (value.instantExecute.confirmed) {
                changed = true
                next[key] = {
                    ...value,
                    instantExecute: {
                        confirmed: false,
                        observedRunning: false,
                        completed: false,
                    },
                }
            } else {
                next[key] = value
            }
        }
        if (changed) {
            this.setState({ composerUiByEditorId: next })
        }
    }

    /**
     * Receives a composer's props after each commit, from the composer's own
     * Logic, and reacts to the changes that need the chat Logic.
     */
    updateComposer(props: AIChatComposerProps): void {
        const previous = this.composerProps.get(props.editorId)
        this.composerProps.set(props.editorId, props)
        const refs = this.getComposerRefs(props.editorId)
        refs.latestContent = props.content

        if (
            !previous ||
            previous.content !== props.content ||
            previous.modelSelectionEnabled !== props.modelSelectionEnabled ||
            previous.isRunning !== props.isRunning ||
            previous.availableModelsLoadState !==
                props.availableModelsLoadState ||
            previous.selectedModelIds.join('\n') !==
                props.selectedModelIds.join('\n') ||
            previous.providerNativeModelSelector !==
                props.providerNativeModelSelector
        ) {
            this.syncComposerAfterRender(props.editorId)
        }
        if (
            !previous ||
            previous.selectedModelValue !== props.selectedModelValue ||
            previous.hasOpenRouterKey !== props.hasOpenRouterKey ||
            previous.readOnly !== props.readOnly ||
            previous.isRunning !== props.isRunning ||
            previous.hidePrimaryAction !== props.hidePrimaryAction ||
            previous.hideFooterActions !== props.hideFooterActions ||
            previous.editMode !== props.editMode
        ) {
            this.updateComposerVoiceInputs(props.editorId)
        }
    }

    private syncComposerAfterRender(editorId: string): void {
        const props = this.composerProps.get(editorId)
        if (!props || this.signal.aborted) return
        const composerUi = this.getComposerUiState(editorId)
        if (
            props.modelSelectionEnabled === false &&
            composerUi.isModelDropdownOpen
        ) {
            this.setComposerUiState(editorId, { isModelDropdownOpen: false })
        }
        if (!props.providerNativeModelSelector) {
            props.onModelSelectorOpen?.()
        }
        if (props.onContentRendered && props.content != null) {
            props.onContentRendered()
        }
        const current = this.getComposerUiState(editorId)
        if (!current.instantExecute.confirmed) return
        if (props.isRunning && !current.instantExecute.observedRunning) {
            this.setComposerUiState(editorId, {
                instantExecute: {
                    ...current.instantExecute,
                    observedRunning: true,
                },
            })
        } else if (
            current.instantExecute.observedRunning &&
            !props.isRunning &&
            !current.instantExecute.completed
        ) {
            this.setComposerUiState(editorId, {
                instantExecute: { ...current.instantExecute, completed: true },
            })
        }
    }

    /**
     * Reads the global editor command queue live. Render passes the chat
     * state so the value is read again on each chat state change.
     */
    hasPendingInstantExecuteCommand(
        editorId: string,
        _state: Readonly<AIChatState>,
    ): boolean {
        return (
            this.deps.globalLogic.getPendingEditorCommands?.(editorId) ?? []
        ).some((command) =>
            command.operations.some(
                (operation) =>
                    operation.type === 'confirmEdit' &&
                    operation.options?.instantExecute === true,
            ),
        )
    }

    /**
     * An instant execute runs through the draft composer: the command fills
     * and confirms it, then the send moves the draft into the thread. Until
     * then the timeline shows the draft as already sent.
     */
    isInstantExecuteInFlight(
        editorId: string,
        state: Readonly<AIChatState>,
    ): boolean {
        return (
            this.hasPendingInstantExecuteCommand(editorId, state) ||
            this.getComposerUiState(editorId, state).instantExecute.confirmed
        )
    }

    /** The prompt of an instant execute, before the composer holds it. */
    getInstantExecuteDraftContent(
        editorId: string,
        draftContent: JSONContent,
        _state: Readonly<AIChatState>,
    ): JSONContent {
        for (const command of this.deps.globalLogic.getPendingEditorCommands?.(
            editorId,
        ) ?? []) {
            const operation = command.operations.find(
                (candidate) => candidate.type === 'setDocumentContent',
            )
            if (operation?.type === 'setDocumentContent') {
                return operation.content
            }
        }
        return draftContent
    }

    setComposerEditorRef(
        editorId: string,
        instance: MemexEditorRef | null,
        forwardedRef?:
            | ((instance: MemexEditorRef | null) => void)
            | { current: MemexEditorRef | null }
            | null,
    ): void {
        this.getComposerRefs(editorId).editor = instance
        if (typeof forwardedRef === 'function') {
            forwardedRef(instance)
        } else if (forwardedRef) {
            forwardedRef.current = instance
        }
    }

    onComposerContentChanged(editorId: string, content: JSONContent): void {
        const props = this.composerProps.get(editorId)
        if (!props) return
        this.getComposerRefs(editorId).latestContent = content
        if (props.debugAskAIEnabled) {
            this.deps.services.logger.debug(
                '[AskAI][ai-chat-input] content changed',
                {
                    editorId,
                    editMode: props.editMode,
                },
            )
        }
        props.onDraftContentChanged?.(content)
    }

    onComposerConfirm(
        editorId: string,
        options?: EditorConfirmEditOptions,
    ): void {
        const props = this.composerProps.get(editorId)
        if (!props) return
        if (options?.instantExecute) {
            const current = this.getComposerUiState(editorId)
            this.setComposerUiState(editorId, {
                instantExecute: { ...current.instantExecute, confirmed: true },
            })
        }
        const content = this.getComposerRefs(editorId).latestContent
        if (content != null) props.onContentChanged?.(content)
        this.getComposerRefs(editorId).editor?.onBlur()
        props.onConfirm(options)
    }

    /**
     * The confirm action of a message's composer: sends the message, or queues
     * it as a follow-up while a reply is streaming.
     */
    confirmMessage(
        msg: AIChatState['messages'][number],
        params: {
            index: number
            isLastMessage: boolean
            debugAskAIEnabled: boolean
            options?: EditorConfirmEditOptions
        },
    ): void {
        const { index, isLastMessage, debugAskAIEnabled, options } = params
        const state = this.state
        if (debugAskAIEnabled) {
            this.deps.services.logger.debug('[AskAI][ai-chat-view] onConfirm', {
                messageId: msg.id,
                threadId: state.threadId,
                authGateState: state.authGateState,
            })
        }
        this.setActiveEditorId(msg.id.toString())
        if (
            state.editingQueuedFollowUpId != null &&
            isLastMessage &&
            msg.llmMessage == null
        ) {
            this.saveQueuedFollowUpEdit()
            return
        }
        if (state.isStreaming && isLastMessage && msg.llmMessage == null) {
            this.sendFollowUpWhileRunning(Number(msg.id), false)
            return
        }
        // The message waits until the provider's model has loaded; the model
        // picker shows "Loading model..." meanwhile.
        if (this.isChatModelLoadingFor(this.liveViewSource())) {
            this.confirmOnceModelLoaded(() => this.confirmMessage(msg, params))
            return
        }
        const sentMessages = state.messages.filter(
            (m) => m.llmMessage !== undefined,
        )
        const isFirstMessageInEmptyArray = sentMessages.length === 0
        const isFirstMessage = index === 0

        const instantSendBypass =
            options?.instantExecute === true
                ? {
                      bypassAuthGate: true,
                      bypassClientActionGate: true,
                  }
                : undefined

        void this.sendMessage(Number(msg.id), {
            ...instantSendBypass,
            userActionId: options?.userActionId,
        }).catch((error) =>
            this.handleSendMessageError(
                error,
                'AI chat send message UI failed',
            ),
        )

        if (
            !((isFirstMessageInEmptyArray && isFirstMessage) || isLastMessage)
        ) {
            this.setEditMode(msg.id.toString(), 'view')
        }
    }

    private confirmOnceModelLoaded(confirm: () => void): void {
        this.cancelConfirmOnceModelLoaded?.()
        const threadId = this.state.threadId
        const stop = () => {
            unsubscribe()
            if (this.cancelConfirmOnceModelLoaded === stop) {
                this.cancelConfirmOnceModelLoaded = null
            }
        }
        const unsubscribe = this.subscribe(() => {
            if (this.state.threadId !== threadId) {
                stop()
                return
            }
            if (this.isChatModelLoadingFor(this.liveViewSource())) return
            stop()
            confirm()
        })
        this.cancelConfirmOnceModelLoaded = stop
        this.registerCleanup(stop)
    }

    onComposerActivation(editorId: string): void {
        const props = this.composerProps.get(editorId)
        if (props?.readOnly && props.onReadOnlyActivation) {
            props.onReadOnlyActivation()
            return
        }
        props?.onFocus?.()
    }

    onInactiveComposerMouseDown(editorId: string): void {
        const props = this.composerProps.get(editorId)
        if (props?.readOnly && props.onReadOnlyActivation) {
            props.onReadOnlyActivation()
            return
        }
        this.getComposerRefs(editorId).editor?.focusWithoutHostScroll(true)
    }

    toggleComposerModelDropdown(editorId: string): void {
        const current = this.getComposerUiState(editorId)
        const isModelDropdownOpen = !current.isModelDropdownOpen
        this.setComposerUiState(editorId, { isModelDropdownOpen })
        if (isModelDropdownOpen)
            this.composerProps.get(editorId)?.onModelSelectorOpen?.()
    }

    setComposerModelDropdownOpen(
        editorId: string,
        isModelDropdownOpen: boolean,
    ): void {
        this.setComposerUiState(editorId, { isModelDropdownOpen })
    }

    setComposerOpenRouterKeyManagerOpen(
        editorId: string,
        isOpenRouterKeyManagerOpen: boolean,
    ): void {
        this.setComposerUiState(editorId, { isOpenRouterKeyManagerOpen })
    }

    markComposerInitialDisplayReady(editorId: string): void {
        this.setComposerUiState(editorId, { isInitialEditorDisplayReady: true })
        this.composerProps.get(editorId)?.onInitialDisplayReady?.()
    }

    private getComposerVoiceInputProps(
        editorId: string,
        props = this.composerProps.get(editorId),
    ): EditorVoiceInputLogicProps {
        const refs = this.getComposerRefs(editorId)
        const editorRef = {
            get current() {
                return refs.editor
            },
        } as { current: MemexEditorRef | null }
        return {
            voiceCaptureService: this.deps.services.voiceCapture,
            mediaTranscription: this.deps.bgModules.mediaTranscription,
            browserFile: this.deps.services.browserFile,
            editorRef,
            modelSelection:
                props?.selectedModelValue === AI_CHAT_AUTO_MODEL_ID
                    ? ({ kind: 'auto' } as const)
                    : {
                          kind: 'custom' as const,
                          modelId: props?.selectedModelValue ?? '',
                          fundingSource: 'byok' as const,
                      },
            disabled:
                props?.readOnly ||
                props?.isRunning ||
                props?.hidePrimaryAction === true ||
                props?.hideFooterActions === true ||
                props?.editMode !== 'edit',
            onSend: (userActionId: string) =>
                this.onComposerConfirm(editorId, { userActionId }),
        }
    }

    getComposerVoiceInputLogic(
        editorId: string,
        props: AIChatComposerProps,
    ): EditorVoiceInputLogic {
        return this.plugins.voiceInputs.get(
            editorId,
            this.getComposerVoiceInputProps(editorId, props),
        )
    }

    private updateComposerVoiceInputs(editorId: string): void {
        if (this.signal.aborted) return
        this.plugins.voiceInputs.updateComposerInputs(
            editorId,
            this.getComposerVoiceInputProps(editorId),
        )
    }

    setChatSurfaceElement = (element: HTMLDivElement | null): void => {
        if (this.chatSurfaceElement === element) return
        this.unobserveChatSurfaceResize?.()
        this.unobserveChatSurfaceResize = undefined
        this.chatSurfaceElement = element
        if (!element) return
        const updateWidth = () =>
            this.setThreadHistorySidebarAvailableWidth(
                element.getBoundingClientRect().width,
            )
        updateWidth()
        this.unobserveChatSurfaceResize = observeResize(element, updateWidth)
    }

    openThreadHistoryMenu = (threadId: string, target: HTMLElement): void => {
        this.setState({ threadHistoryMenu: { threadId, target } })
    }

    closeThreadHistoryMenu = (): void => {
        this.setState({ threadHistoryMenu: null })
    }

    // The thread composer floats over the timeline, as in T3 Code. Its height
    // becomes space at the end of the list, so the last message scrolls above it.
    setThreadComposerOverlayElement = (
        element: HTMLDivElement | null,
    ): void => {
        if (this.threadComposerOverlayElement === element) return
        this.unobserveThreadComposerOverlayResize?.()
        this.unobserveThreadComposerOverlayResize = undefined
        this.threadComposerOverlayElement = element
        if (!element) return
        const updateHeight = () => {
            const height = Math.ceil(element.getBoundingClientRect().height)
            if (
                height <= 0 ||
                height === this.state.threadComposerOverlayHeight
            )
                return
            this.setState({ threadComposerOverlayHeight: height })
        }
        updateHeight()
        this.unobserveThreadComposerOverlayResize = observeResize(
            element,
            updateHeight,
        )
    }

    setMessageListElement = (element: HTMLDivElement | null): void => {
        this.messageListElement = element
    }

    handleMessageListScroll = (event: {
        target: EventTarget | null
        currentTarget: HTMLDivElement
    }): void => {
        if (event.target !== event.currentTarget) return
        this.currentInputs.onMainContentScrolledChange?.(
            event.currentTarget.scrollTop > 0,
        )
    }

    setShareButtonElement(element: HTMLButtonElement | null): void {
        this.shareButtonMutableRef.current = element
    }

    markInitialComposerEditorReady(editorId: string): void {
        const readyKey = `${this.state.threadId ?? 'new-thread'}:${editorId}`
        if (this.state.readyInitialComposerEditorIds.includes(readyKey)) return
        const readyEditorIds = [
            ...this.state.readyInitialComposerEditorIds,
            readyKey,
        ]
        if (
            this.state.threadId != null &&
            this.state.threadLoadState === 'success' &&
            this.state.messages.some((message) => message.llmMessage != null) &&
            this.state.messages.every((message) => {
                const messageEditorId =
                    message.llmMessage?.role === 'assistant'
                        ? `ai-chat-${message.id}`
                        : this.getEditorCacheId(message.id.toString())
                return readyEditorIds.includes(
                    `${this.state.threadId}:${messageEditorId}`,
                )
            })
        ) {
            readyEditorIds.push(`${this.state.threadId}:initial-thread`)
        }
        this.setState({
            readyInitialComposerEditorIds: readyEditorIds,
        })
    }

    isInitialComposerEditorReady(
        editorId: string,
        state = this.state,
    ): boolean {
        return state.readyInitialComposerEditorIds.includes(
            `${state.threadId ?? 'new-thread'}:${editorId}`,
        )
    }

    openShareDropdown = (): void => {
        if (this.state.shareCreationState !== 'running') {
            this.setState({
                shareCreationState: 'pristine',
                shareCreationError: null,
            })
        }
        this.setState({
            shareUrl: undefined,
            isShareDropdownOpen: true,
            shareAnchorElement: this.shareButtonMutableRef.current,
        })
        void this.loadSharedThreadLinks()
    }

    closeShareDropdown = (): void =>
        this.setState({ isShareDropdownOpen: false })

    private getCurrentSharedThreadLink(): SharedLibraryEntryLinkListItem | null {
        return this.state.threadId
            ? (this.state.sharedThreadLinks.find(
                  (link) => link.contentId === this.state.threadId,
              ) ?? null)
            : null
    }

    buildPublicSharedThreadUrl = (
        token: string,
        threadId = this.state.threadId,
    ): string =>
        threadId
            ? getMemexUrl(
                  buildSharedAskPath({
                      threadContentEntityId: threadId,
                      inviteToken: token,
                  }),
              )
            : getMemexUrl(`/invite?key=${encodeURIComponent(token)}`)

    private async loadSharedThreadLinks(): Promise<void> {
        const signal = this.sharedThreadLinksRequest.start()
        this.setState({
            sharedThreadLinksLoadState: 'running',
            sharedThreadLinksLoadError: null,
        })
        try {
            const result =
                await this.deps.bgModules.search.listSharedLibraryEntryLinks({
                    accessMode: 'public_link',
                    ...(this.state.threadId
                        ? { contentId: this.state.threadId }
                        : {}),
                    contentType: 'chatThread',
                })
            if (signal.aborted) return
            this.setState({
                sharedThreadLinks: result.links.filter(
                    (link) => link.accessMode === 'public_link',
                ),
            })
            this.setState({ sharedThreadLinksLoadState: 'success' })
        } catch (error) {
            if (signal.aborted) return
            this.setState({
                sharedThreadLinksLoadState: 'error',
                sharedThreadLinksLoadError:
                    error instanceof Error
                        ? error.message
                        : 'Failed to load shared thread links',
            })
        }
    }

    createSharedThreadLink = (): void => {
        if (this.state.shareCreationState === 'running') return
        const currentSharedThreadLink = this.getCurrentSharedThreadLink()
        if (currentSharedThreadLink) {
            const shareUrl = this.buildPublicSharedThreadUrl(
                currentSharedThreadLink.publicToken,
            )
            this.setState({ shareUrl })
            void this.executeTask('shareCreation', async () => {
                await copyTextToClipboard(
                    this.deps.services.clipboard,
                    shareUrl,
                ).catch(() => undefined)
            })
            return
        }
        const canShare =
            !this.currentInputs.readOnly &&
            Boolean(this.state.threadId) &&
            this.state.messages.some(
                (message) => message.llmMessage?.role === 'assistant',
            ) &&
            !this.state.isStreaming &&
            this.state.threadLoadState !== 'running'
        const threadId = this.state.threadId
        if (!threadId || !canShare) return
        void this.executeTask('shareCreation', async () => {
            try {
                const sharedLink =
                    await this.deps.bgModules.search.ensureSharedLibraryEntryLink(
                        {
                            contentId: threadId,
                            accessMode: 'public_link',
                        },
                    )
                if (!sharedLink.publicToken)
                    throw new Error('The shared thread link was not returned')
                const shareUrl = this.buildPublicSharedThreadUrl(
                    sharedLink.publicToken,
                )
                this.setState({
                    shareUrl,
                    sharedThreadLinks: [
                        sharedLink,
                        ...this.state.sharedThreadLinks.filter(
                            (link) =>
                                link.sharedResourceId !==
                                    sharedLink.sharedResourceId &&
                                link.contentId !== sharedLink.contentId,
                        ),
                    ],
                })
                await copyTextToClipboard(
                    this.deps.services.clipboard,
                    shareUrl,
                ).catch(() => undefined)
            } catch (error) {
                throw new Error(
                    error instanceof Error
                        ? error.message
                        : 'Failed to create shared thread link',
                )
            }
        })
    }

    get shareButtonRef(): HTMLButtonElement | null {
        return this.shareButtonMutableRef.current
    }

    shouldAnimateVanillaChatEntry(params: {
        isVanillaChatThread: boolean
        isSurfaceActive: boolean
        isReadOnly: boolean
    }): boolean {
        const shouldAnimate =
            params.isVanillaChatThread &&
            params.isSurfaceActive &&
            !params.isReadOnly &&
            !this.hasAnimatedVanillaChatEntry
        if (!params.isSurfaceActive) this.hasAnimatedVanillaChatEntry = false
        if (shouldAnimate) this.hasAnimatedVanillaChatEntry = true
        return shouldAnimate
    }

    syncMainViewAfterRender(): void {
        if (this.signal.aborted) return
        this.messageListElement?.style.setProperty(
            '--memex-ai-chat-message-list-height',
            `${this.messageListElement.clientHeight}px`,
        )
        const { messages, isStreaming, targetMessageId, threadLoadState } =
            this.state
        const latestSentUserMessageId =
            messages
                .toReversed()
                .find((message) => message.llmMessage?.role === 'user')?.id ??
            null
        if (
            latestSentUserMessageId != null &&
            latestSentUserMessageId !== this.previousLatestSentUserMessageId &&
            isStreaming &&
            this.messageListElement
        ) {
            const message = this.messageListElement.querySelector(
                `#message-${latestSentUserMessageId}`,
            ) as HTMLElement | null
            if (message) {
                const listRect = this.messageListElement.getBoundingClientRect()
                const messageRect = message.getBoundingClientRect()
                const paddingTop =
                    Number.parseFloat(
                        window.getComputedStyle(this.messageListElement)
                            .paddingTop,
                    ) || 0
                this.messageListElement.scrollTo({
                    top: Math.max(
                        0,
                        this.messageListElement.scrollTop +
                            messageRect.top -
                            listRect.top -
                            paddingTop,
                    ),
                    behavior: 'smooth',
                })
                this.previousLatestSentUserMessageId = latestSentUserMessageId
            }
        }
        if (!isStreaming) {
            this.previousLatestSentUserMessageId = latestSentUserMessageId
        }
        if (targetMessageId == null) {
            this.lastHighlightedMessageId = null
        }
        if (
            targetMessageId != null &&
            targetMessageId !== this.lastHighlightedMessageId &&
            threadLoadState === 'success' &&
            this.messageListElement
        ) {
            const message = this.messageListElement.querySelector(
                `#message-${targetMessageId}`,
            )
            if (message) {
                this.lastHighlightedMessageId = targetMessageId
                this.setState({ highlightedMessageId: targetMessageId })
                if (this.highlightedMessageTimer)
                    clearTimeout(this.highlightedMessageTimer)
                this.highlightedMessageTimer = setTimeout(() => {
                    if (this.state.highlightedMessageId === targetMessageId) {
                        this.setState({ highlightedMessageId: null })
                    }
                }, 2400)
            }
        }
    }

    private get isDebugAskAIEnabled(): boolean {
        return (
            this.state.debugAskAIEnabled || isAskAIGlobalDebugOverrideEnabled()
        )
    }

    toggleAgentActivityHistory = (): void => {
        this.setState({
            isAgentActivityHistoryExpanded:
                !this.state.isAgentActivityHistoryExpanded,
        })
    }

    toggleAgentActivitySection = (sectionId: string): void => {
        this.setState({
            expandedAgentActivitySectionIds: {
                ...this.state.expandedAgentActivitySectionIds,
                [sectionId]:
                    !this.state.expandedAgentActivitySectionIds[sectionId],
            },
        })
    }

    private isAgentActivityRunning(
        agentChat: AgentChatState,
        isStreaming: boolean = this.state.isStreaming,
    ): boolean {
        return (
            isStreaming ||
            agentChat.connectionStatus === 'starting' ||
            agentChat.connectionStatus === 'streaming' ||
            agentChat.connectionStatus === 'reconnecting'
        )
    }

    private syncAgentActivityClock(
        agentChat: AgentChatState,
        isStreaming: boolean = this.state.isStreaming,
    ): void {
        if (this.signal.aborted) return
        const isRunning = this.isAgentActivityRunning(agentChat, isStreaming)

        if (!isRunning) {
            if (this.agentActivityClock != null) {
                cancelAnimationFrame(this.agentActivityClock)
                this.agentActivityClock = null
            }
            return
        }

        if (this.agentActivityClock != null) {
            return
        }

        this.agentActivityClock = requestAnimationFrame(() => {
            this.agentActivityClock = null
            if (
                !this.isAgentActivityRunning(this.state, this.state.isStreaming)
            ) {
                return
            }

            const nowMs = Date.now()
            if (
                Math.floor(nowMs / 1000) !==
                Math.floor(this.state.agentActivityNowMs / 1000)
            ) {
                this.setState({ agentActivityNowMs: nowMs })
            }
            this.syncAgentActivityClock(this.state)
        })
    }

    private completeAgentActivity(
        agentChat: AgentChatState,
        nowMs: number,
    ): AgentChatState {
        if (
            !agentChat.activityStartedAt ||
            agentChat.activityCompletedAt ||
            agentChat.connectionStatus === 'waiting_for_input' ||
            agentChat.connectionStatus === 'waiting_for_approval' ||
            agentChat.connectionStatus === 'waiting_for_billing'
        ) {
            return agentChat
        }

        return {
            ...agentChat,
            activityCompletedAt: new Date(nowMs).toISOString(),
        }
    }

    private getLiveGlobalState(): AIChatGlobalState {
        return this.deps.globalLogic.state
    }

    /**
     * The snapshot the chat's model, credit, draft and reference values derive
     * from. Render passes the snapshots it observes; Logic code uses the live
     * ones.
     */
    getViewSource(source: AIChatViewSource): AIChatViewSourceSnapshot {
        return {
            state: source.state,
            aiChatSettings: this.getAiChatSettingsFor(
                source.storedAiChatSettings,
            ),
            userEntitlements: source.userEntitlements,
        }
    }

    private liveViewSource(): AIChatViewSourceSnapshot {
        const globalState = this.getLiveGlobalState()
        return this.getViewSource({
            state: this.state,
            storedAiChatSettings:
                this.deps.globalLogic.plugins.settings.state.settings?.aiChat,
            userEntitlements: globalState.user?.entitlements,
        })
    }

    getEditorCacheId(id: string): string {
        return getAiChatEditorId({ id })
    }

    approveSelectedAgentActions = async (
        approval: AgentRunApproval,
    ): Promise<void> => {
        await this.decideAgentApproval(
            approval,
            this.getSelectedApprovalActionIds(approval),
        )
    }

    rejectAgentApproval = async (approval: AgentRunApproval): Promise<void> => {
        await this.decideAgentApproval(approval, [])
    }

    toggleAgentApprovalAction = (params: {
        approval: AgentRunApproval
        actionId: string
        isSelected: boolean
    }): void => {
        const selectedActionIds = new Set(
            this.getSelectedApprovalActionIds(params.approval),
        )
        if (params.isSelected) {
            selectedActionIds.add(params.actionId)
        } else {
            selectedActionIds.delete(params.actionId)
        }

        this.setState({
            approvalActionSelections: {
                ...this.state.approvalActionSelections,
                [params.approval.id]: [...selectedActionIds],
            },
        })
    }

    private applyAgentStreamMessage(message: AgentRunStreamMessage): void {
        if (message.heartbeat) {
            return
        }

        const agentChat = applyAgentRunStreamMessage(
            getAgentChatState(this.state),
            message,
        )
        const hasStartedNewRun =
            agentChat.run?.id != null && agentChat.run.id !== this.state.run?.id
        const references = [
            ...(message.referenceContext?.contentEntities ?? []),
            ...(message.event
                ? this.getReferenceEntitiesFromAgentEvent(message.event)
                : []),
        ]
        if (references.length) {
            this.cacheContentEntities(
                references.map(withLocalReferenceDisplayTitleFallback),
            )
        }

        this.syncAgentActivityClock(agentChat)
        this.setState({
            ...getAgentChatState(agentChat),
            agentActivityNowMs: Date.now(),
            ...(hasStartedNewRun
                ? {
                      isAgentActivityHistoryExpanded: false,
                      expandedAgentActivitySectionIds: {},
                  }
                : {}),
        })
    }

    private async decideAgentApproval(
        approval: AgentRunApproval,
        approvedActionIds: string[],
    ): Promise<void> {
        if (this.state.decidingApprovalIds[approval.id]) {
            return
        }

        this.setState({
            decidingApprovalIds: {
                ...this.state.decidingApprovalIds,
                [approval.id]: true,
            },
        })

        try {
            const providerExecutionId = this.providerApprovalExecutionIds.get(
                approval.id,
            )
            if (providerExecutionId) {
                await this.deps.bgModules.aiExecutions.decideApproval(
                    providerExecutionId,
                    approval.id,
                    {
                        decision: approvedActionIds.includes(approval.id)
                            ? 'approved'
                            : 'rejected',
                    },
                )
                this.providerApprovalExecutionIds.delete(approval.id)
                const {
                    [approval.id]: _selection,
                    ...approvalActionSelections
                } = this.state.approvalActionSelections
                const { [approval.id]: _decision, ...decidingApprovalIds } =
                    this.state.decidingApprovalIds
                this.setState({
                    approvalActionSelections,
                    decidingApprovalIds,
                    connectionStatus: 'streaming',
                    pendingApprovals: this.state.pendingApprovals.filter(
                        (pending) => pending.id !== approval.id,
                    ),
                })
                return
            }
            throw new Error(
                'This approval is no longer active. Start a new chat to continue.',
            )
        } catch (error) {
            const { [approval.id]: _decision, ...decidingApprovalIds } =
                this.state.decidingApprovalIds
            this.setState({
                decidingApprovalIds,
                threadLoadError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    private getSelectedApprovalActionIds(approval: AgentRunApproval): string[] {
        const selectedActionIds =
            this.state.approvalActionSelections[approval.id]
        if (selectedActionIds) {
            return selectedActionIds.filter((actionId) =>
                approval.requestedActions.some(
                    (action) => action.actionId === actionId,
                ),
            )
        }

        return approval.requestedActions.map((action) => action.actionId)
    }

    private async getAgentChatThread(
        threadId: string,
    ): Promise<ContentEntity[] | null> {
        return this.deps.bgModules.aiChat.getThread(threadId)
    }

    private async deleteAgentChatThread(threadId: string): Promise<void> {
        await this.deps.bgModules.aiChat.deleteThread(threadId)
    }

    private async fetchAgentOpenRouterModels(
        _openRouterApiKey?: string,
        modelIds?: string[],
    ): Promise<OpenRouterModelSummary[]> {
        return this.deps.bgModules.settings.fetchOpenRouterModels(modelIds)
    }

    private getAgentSelectedContentIds(request: AIChatStreamRequest): string[] {
        const { referenceContentIds } = extractReferencesFromTiptapJSON({
            content: request.editorContentJson.content ?? [],
        })
        const unsavedReferenceIds = new Set(
            request.unsavedReferences?.map(
                (reference) => reference.clientReferenceId,
            ) ?? [],
        )
        return [
            ...new Set([
                ...referenceContentIds.filter(
                    (contentId) => !unsavedReferenceIds.has(contentId),
                ),
                ...(request.additionalSelectedContentIds ?? []),
            ]),
        ]
    }

    private getAgentPrompt(request: AIChatStreamRequest): string {
        const prompt = extractPlainTextFromEditorNode(request.editorContentJson)
            .trim()
            .replace(/^User Request:\s*/i, '')
        return prompt || 'Continue.'
    }

    private getReferenceEntityFromAgentEvent(
        event: AgentRunEvent,
    ): ContentEntity | undefined {
        const contentEntity = event.payload.contentEntity
        return contentEntity != null &&
            typeof contentEntity === 'object' &&
            !Array.isArray(contentEntity) &&
            'id' in contentEntity
            ? (contentEntity as ContentEntity)
            : undefined
    }

    private getReferenceEntitiesFromAgentEvent(
        event: AgentRunEvent,
    ): ContentEntity[] {
        const grouped = event.payload.contentEntities
        if (Array.isArray(grouped)) {
            return grouped.filter(
                (entity): entity is ContentEntity =>
                    entity != null &&
                    typeof entity === 'object' &&
                    !Array.isArray(entity) &&
                    'id' in entity,
            )
        }
        const reference = this.getReferenceEntityFromAgentEvent(event)
        return reference ? [reference] : []
    }

    private getConnectedProviderRuntimeConnections(
        src: AIChatViewSourceSnapshot = this.liveViewSource(),
    ): ProviderRuntimeConnectionSummary[] {
        const connections: AiProviderConnectionSummary[] =
            src.aiChatSettings.config.aiProviderConnections
        return connections.filter(
            (connection): connection is ProviderRuntimeConnectionSummary =>
                !isOpenRouterKeyStatusConnection(connection) &&
                connection.status === 'connected',
        )
    }

    private async listConnectedProviderRuntimeConnections(): Promise<
        ProviderRuntimeConnectionSummary[]
    > {
        const connections =
            await this.deps.bgModules.aiExecutions.listConnections()
        return connections
            .filter((connection) => connection.status === 'connected')
            .map(({ id, provider, authMode, status }) => ({
                id,
                provider,
                authMode,
                status,
            }))
    }

    private resolveConfiguredModelSource(
        connectionsArg?: ProviderRuntimeConnectionSummary[],
        src: AIChatViewSourceSnapshot = this.liveViewSource(),
    ): AIChatModelSource | null {
        const connections =
            connectionsArg ?? this.getConnectedProviderRuntimeConnections(src)
        const connectedConnectionIds = new Set([
            ...connections.map((connection) => connection.id),
            ...src.aiChatSettings.config.aiProviderConnections
                .filter(
                    (connection) =>
                        !isOpenRouterKeyStatusConnection(connection) &&
                        connection.status === 'connected',
                )
                .map((connection) => connection.id),
        ])
        if (
            src.state.threadRuntime === 'provider' &&
            src.state.providerRuntimeConnectionId &&
            connectedConnectionIds.has(src.state.providerRuntimeConnectionId)
        ) {
            return {
                type: 'provider_runtime',
                connectionId: src.state.providerRuntimeConnectionId,
            }
        }

        const selectedModel = parseModelSelectionValue(
            src.aiChatSettings.config.selectedModelId ?? '',
        )
        if (selectedModel?.source.type === 'provider_runtime') {
            const selectedSource = selectedModel.source
            const selectedProvider =
                selectedSource.provider ??
                (selectedSource.connectionId
                    ? src.aiChatSettings.config.providerRuntime.connections[
                          selectedSource.connectionId
                      ]?.provider
                    : undefined)
            const selectedConnection = connections.find(
                (connection) =>
                    (selectedProvider
                        ? connection.provider === selectedProvider
                        : connection.id === selectedSource.connectionId) &&
                    connectedConnectionIds.has(connection.id),
            )
            return selectedConnection
                ? {
                      type: 'provider_runtime',
                      connectionId: selectedConnection.id,
                  }
                : null
        }

        if (
            src.state.threadRuntime == null &&
            !this.getHasExplicitChatModelSelectionFor(src)
        ) {
            const defaultConnectionId =
                src.state.defaultChatSelection?.connectionId
            return defaultConnectionId &&
                connectedConnectionIds.has(defaultConnectionId)
                ? {
                      type: 'provider_runtime',
                      connectionId: defaultConnectionId,
                  }
                : null
        }

        const configured =
            src.state.selectedModelSource ??
            src.aiChatSettings.config.selectedModelSource
        if (configured?.type === 'openrouter') {
            // OpenRouter chats run through the provider runtime's OpenRouter
            // connection, never through another connected provider.
            const openRouterConnection = connections.find(
                (connection) =>
                    connection.provider === 'openrouter' &&
                    connectedConnectionIds.has(connection.id),
            )
            return openRouterConnection
                ? {
                      type: 'provider_runtime',
                      connectionId: openRouterConnection.id,
                  }
                : null
        }
        if (
            configured?.type === 'provider_runtime' &&
            connectedConnectionIds.has(configured.connectionId)
        ) {
            return configured
        }

        const configuredConnectionId =
            src.aiChatSettings.config.providerRuntime.connectionId
        if (
            configuredConnectionId &&
            connectedConnectionIds.has(configuredConnectionId)
        ) {
            return {
                type: 'provider_runtime',
                connectionId: configuredConnectionId,
            }
        }
        if (connections[0]) {
            return {
                type: 'provider_runtime',
                connectionId: connections[0].id,
            }
        }
        return { type: 'openrouter' }
    }

    private get hasExplicitChatModelSelection(): boolean {
        return this.getHasExplicitChatModelSelectionFor(this.liveViewSource())
    }

    private getHasExplicitChatModelSelectionFor(
        src: AIChatViewSourceSnapshot,
    ): boolean {
        if (src.state.selectedModelSource?.type === 'provider_runtime') {
            return true
        }
        if (src.state.openRouterRuntimeModelId !== undefined) {
            return src.state.openRouterRuntimeModelId != null
        }
        const selectedModelId = src.aiChatSettings.config.selectedModelId
        return (
            !!selectedModelId &&
            selectedModelId !== AI_CHAT_AUTO_MODEL_ID &&
            parseModelSelectionValue(selectedModelId)?.modelId !==
                AI_CHAT_AUTO_MODEL_ID
        )
    }

    private get unavailableChatModelMessage(): string {
        return this.getUnavailableChatModelMessageFor(this.liveViewSource())
    }

    private getUnavailableChatModelMessageFor(
        src: AIChatViewSourceSnapshot,
    ): string {
        if (this.getHasExplicitChatModelSelectionFor(src)) {
            return 'The account for the selected model is no longer connected. Reconnect it or choose another model.'
        }
        return (
            src.state.defaultChatSelectionError ??
            'Connect an AI provider or OpenRouter before sending a message.'
        )
    }

    /**
     * The model a send uses. Throws when none is usable; an unusable provider
     * connection carries the authentication error code, so the reply offers
     * Reconnect.
     */
    private getSendableChatModelId(): string {
        const src = this.liveViewSource()
        const sendError = this.getSendModelErrorFor(src)
        if (sendError) throw sendError
        return this.getSelectedChatModelIdFor(src)
    }

    /**
     * Why a send cannot use the selected model, from the provider connections
     * the client holds; an unusable provider connection carries the
     * authentication error code, so the reply offers Reconnect.
     */
    getSendModelErrorFor(
        src: AIChatViewSourceSnapshot,
    ): (Error & { errorCode?: string }) | null {
        try {
            this.getSelectedChatModelIdFor(src)
            return null
        } catch (error) {
            const reauthConnection =
                src.aiChatSettings.config.aiProviderConnections.find(
                    (connection) =>
                        !isOpenRouterKeyStatusConnection(connection) &&
                        connection.status === 'reauthentication_required',
                )
            const isConnectionUnavailable =
                this.getSelectedModelSourceFor(src) == null &&
                (reauthConnection != null ||
                    this.getHasExplicitChatModelSelectionFor(src))
            const sendError: Error & { errorCode?: string } =
                isConnectionUnavailable && reauthConnection
                    ? new Error(
                          `Your ${PROVIDER_RUNTIME_LABELS[reauthConnection.provider]} connection needs to be reconnected. Reconnect it or choose another model.`,
                      )
                    : error instanceof Error
                      ? error
                      : new Error(String(error))
            if (isConnectionUnavailable) {
                sendError.errorCode = AUTHENTICATION_REQUIRED_ERROR_CODE
            }
            return sendError
        }
    }

    private async resolveDefaultChatSelection(): Promise<void> {
        try {
            const selection =
                await this.deps.bgModules.aiExecutions.resolveTaskSelection(
                    'chat',
                )
            this.setState({
                defaultChatSelection: {
                    connectionId: selection.connection.id,
                    modelId: selection.modelId,
                },
                defaultChatSelectionError: null,
            })
        } catch (error) {
            this.setState({
                defaultChatSelection: null,
                defaultChatSelectionError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    private async resolveProviderRuntimeConnection(): Promise<string> {
        const modelId = this.aiChatSettings.config.selectedModelId
        const modelChoice = parseModelSelectionValue(modelId ?? '')
        try {
            const selection =
                await this.deps.bgModules.aiExecutions.resolveTaskSelection(
                    'chat',
                    {
                        modelId:
                            modelChoice?.source.type === 'provider_runtime'
                                ? (modelId ?? undefined)
                                : undefined,
                        connectionId:
                            this.state.threadRuntime === 'provider'
                                ? this.state.providerRuntimeConnectionId
                                : undefined,
                    },
                )
            this.setState({ providerRuntimeConnectionState: 'configured' })
            return selection.connection.id
        } catch (error) {
            this.setState({
                providerRuntimeConnectionState: 'unconfigured',
            })
            throw error
        }
    }

    private mapProviderRuntimeModel(
        connectionId: string,
        model: AiRuntimeModel,
    ): AIChatSelectedModel {
        return mapProviderRuntimeModel(connectionId, model)
    }

    private getProviderRuntimeConnectionModels(
        connection: ProviderRuntimeConnectionSummary,
        src: AIChatViewSourceSnapshot = this.liveViewSource(),
    ): AiRuntimeModel[] {
        if (connection.provider !== 'openrouter') {
            return (
                src.state.providerRuntimeModelsByConnectionId[connection.id] ??
                []
            )
        }
        // OpenRouter models come from the daily OpenRouter catalog: the whole
        // catalog once the picker loaded it, before that the favourite and
        // selected models. Models unable to call tools cannot run.
        return src.state.availableModels.flatMap((model) =>
            model.supportsTools ? [mapOpenRouterCatalogModel(model)] : [],
        )
    }

    private async loadProviderRuntimeModels(
        connectionId?: string,
        options: {
            /**
             * True rediscovers models for all targeted accounts except OpenRouter.
             * A provider name limits discovery to that provider. OpenRouter uses
             * the local catalog, which the picker reloads separately.
             */
            refresh?: boolean | AiRuntimeProvider
            cachedOnly?: boolean
            skipSettingsSave?: boolean
            connectionsFromSettings?: boolean
        } = {},
    ): Promise<void> {
        const signal = this.signal
        if (!options.cachedOnly) {
            this.setState({
                providerRuntimeModelsLoadState: 'running',
                providerRuntimeModelsLoadError: null,
            })
        }
        let connected: ProviderRuntimeConnectionSummary[]
        try {
            connected =
                options.cachedOnly ||
                (options.connectionsFromSettings &&
                    this.deps.globalLogic.plugins.settings.state
                        .aiProviderConnectionsLoadState === 'success')
                    ? this.getConnectedProviderRuntimeConnections()
                    : await this.listConnectedProviderRuntimeConnections()
        } catch (error) {
            this.setState({
                providerRuntimeModelsLoadState: 'error',
                providerRuntimeModelsLoadError:
                    error instanceof Error ? error.message : String(error),
            })
            throw error
        }
        const activeConnectionId =
            connectionId ??
            (this.state.threadRuntime === 'provider'
                ? this.state.providerRuntimeConnectionId
                : undefined)
        const activeConnection = connected.find(
            (connection) => connection.id === activeConnectionId,
        )
        const targetConnections = activeConnection
            ? [activeConnection]
            : connected
        if (
            targetConnections.some(
                (connection) => connection.provider === 'openrouter',
            )
        ) {
            await this.loadOpenRouterFavoriteModelDetails()
            if (signal.aborted) return
        }

        this.setState({
            providerRuntimeModelsLoadState: 'running',
            providerRuntimeModelsLoadError: null,
            providerRuntimeConnections: targetConnections,
            providerRuntimeConnectionState:
                targetConnections.length > 0 || this.hasValidOpenRouterApiKey
                    ? 'configured'
                    : 'unconfigured',
        })

        const configuredAtStart = this.aiChatSettings.config.providerRuntime
        const discoveryByConnectionId: Record<
            string,
            { models: AiRuntimeModel[]; modelsUpdatedAt: number }
        > = {}
        const errors: string[] = []
        let modelsChanged = false

        for (const connection of targetConnections) {
            const stored = configuredAtStart.connections[connection.id]
            const isOpenRouter = connection.provider === 'openrouter'
            if (
                options.cachedOnly &&
                !isOpenRouter &&
                !stored?.availableModels.length
            )
                continue
            try {
                // Each account keeps its own model list: the cached one, the
                // server's list on first use, a rediscovered one on Refresh.
                const models = isOpenRouter
                    ? this.getProviderRuntimeConnectionModels(connection)
                    : options.refresh === true ||
                        options.refresh === connection.provider
                      ? await this.deps.bgModules.aiExecutions.refreshConnectionModels(
                            connection.id,
                        )
                      : stored?.availableModels.length
                        ? stored.availableModels
                        : await this.deps.bgModules.aiExecutions.listConnectionModels(
                              connection.id,
                          )
                // The OpenRouter catalog loads when the picker opens.
                if (isOpenRouter && models.length === 0) continue
                if (models.length === 0) {
                    throw new Error('No available chat models')
                }
                modelsChanged ||=
                    persistsProviderRuntimeModels(connection.provider) &&
                    (models !== stored?.availableModels ||
                        !stored?.modelsUpdatedAt)
                discoveryByConnectionId[connection.id] = {
                    models: [...models].sort((left, right) =>
                        left.name.localeCompare(right.name),
                    ),
                    modelsUpdatedAt:
                        models !== stored?.availableModels ||
                        !stored?.modelsUpdatedAt
                            ? Date.now()
                            : stored.modelsUpdatedAt,
                }
            } catch (error) {
                errors.push(
                    `${PROVIDER_RUNTIME_LABELS[connection.provider]}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                )
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: options.refresh
                            ? 'agent-chat-refresh-provider-models'
                            : 'agent-chat-load-provider-models',
                        errorClass: 'yellow',
                    },
                })
            }
        }

        // Model discovery can overlap with a picker selection. Merge against
        // the latest settings and optimistic state so an older request cannot
        // restore the model that was selected before the request started.
        const configured = this.aiChatSettings.config.providerRuntime
        const configuredModelChoice = parseModelSelectionValue(
            this.aiChatSettings.config.selectedModelId ?? '',
        )
        const nextConnections = { ...configured.connections }
        const modelsByConnectionId: Record<string, AiRuntimeModel[]> = {}
        for (const connection of targetConnections) {
            const discovery = discoveryByConnectionId[connection.id]
            if (!discovery) continue

            const { models, modelsUpdatedAt } = discovery
            // OpenRouter models are read from the shared catalog on demand,
            // not kept per connection.
            if (connection.provider !== 'openrouter')
                modelsByConnectionId[connection.id] = models
            const stored = configured.connections[connection.id]
            const optimisticModelId =
                this.state.providerRuntimeConnectionId === connection.id
                    ? this.state.providerRuntimeModelId
                    : undefined
            const configuredChoiceModelId =
                configuredModelChoice?.source.type === 'provider_runtime' &&
                (configuredModelChoice.source.provider ===
                    connection.provider ||
                    configuredModelChoice.source.connectionId === connection.id)
                    ? configuredModelChoice.modelId
                    : undefined
            const selectedModel =
                resolveCatalogModel(models, optimisticModelId) ??
                resolveCatalogModel(models, configuredChoiceModelId) ??
                resolveCatalogModel(models, stored?.selectedModelId) ??
                models.find((model) => model.isDefault) ??
                models[0]
            modelsChanged ||= stored?.selectedModelId !== selectedModel.id
            nextConnections[connection.id] = {
                provider: connection.provider,
                selectedModelId: selectedModel.id,
                availableModels: persistsProviderRuntimeModels(
                    connection.provider,
                )
                    ? models
                    : [],
                modelsUpdatedAt,
            }
        }

        const selectedSource =
            this.resolveConfiguredModelSource(targetConnections)
        const preferredConnectionId =
            connectionId ??
            (selectedSource?.type === 'provider_runtime'
                ? selectedSource.connectionId
                : undefined) ??
            configured.connectionId
        const selectedConnectionId =
            targetConnections.find(
                (candidate) => candidate.id === preferredConnectionId,
            )?.id ?? targetConnections[0]?.id
        const selectedModels = selectedConnectionId
            ? (discoveryByConnectionId[selectedConnectionId]?.models ?? [])
            : []
        const selectedModel = selectedModels.find(
            (model) =>
                model.id ===
                nextConnections[selectedConnectionId ?? '']?.selectedModelId,
        )

        this.setState({
            providerRuntimeModels: selectedModels,
            providerRuntimeModelsByConnectionId: modelsByConnectionId,
            providerRuntimeModelsLoadState:
                errors.length > 0 &&
                Object.keys(discoveryByConnectionId).length === 0
                    ? 'error'
                    : 'success',
            providerRuntimeModelsLoadError: errors[0] ?? null,
            providerRuntimeConnectionId: selectedConnectionId,
            providerRuntimeModelId: selectedModel?.id,
        })

        const nextProviderRuntime = {
            connectionId: selectedConnectionId ?? null,
            connections: nextConnections,
        }
        if (
            !options.cachedOnly &&
            !options.skipSettingsSave &&
            Object.keys(discoveryByConnectionId).length > 0 &&
            (modelsChanged ||
                nextProviderRuntime.connectionId !== configured.connectionId)
        ) {
            await this.updateAIChatConfig({
                providerRuntime: nextProviderRuntime,
            })
        }
    }

    private async resolveProviderRuntimeConnectionId(): Promise<string> {
        if (
            this.state.providerRuntimeConnectionState === 'configured' &&
            this.state.providerRuntimeConnectionId &&
            this.state.providerRuntimeModelId
        ) {
            return this.state.providerRuntimeConnectionId
        }
        const connectionId = await this.resolveProviderRuntimeConnection()
        const hasSelectedModel =
            this.state.providerRuntimeConnectionId === connectionId &&
            Boolean(this.state.providerRuntimeModelId)
        if (!hasSelectedModel) {
            // Sending must not write settings; the model picker owns that.
            await this.loadProviderRuntimeModels(connectionId, {
                skipSettingsSave: true,
            })
        }
        this.setState({
            threadRuntime: 'provider',
            providerRuntimeConnectionId: connectionId,
        })
        return connectionId
    }

    refreshProviderRuntimeConnection = async (
        openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
    ): Promise<void> => {
        if (openRouterKeyStatus) {
            this.setState({
                openRouterKeyOptimisticStatus: openRouterKeyStatus,
                selectedModelSource: { type: 'openrouter' },
            })
        }
        await this.loadModelsForCurrentRuntime()
    }

    private async buildProviderSourcePackets(
        sources: AgentSource[],
        annotations: AgentSourceAnnotation[],
    ): Promise<AiRuntimeSourcePacket[]> {
        return (
            sources.length
                ? await createMemexSourcePackets({
                      sources,
                      annotations,
                  })
                : []
        ).sort((left, right) => left.id.localeCompare(right.id))
    }

    private async runProviderRuntimeChat(
        session: ActiveChatStreamSession,
        request: AIChatStreamRequest,
        connectionId: string,
        callbacks: {
            onExecutionAccepted?: (execution: AiExecution) => Promise<void>
            onEvent: (event: AIChatStreamEvent) => void
        },
    ): Promise<void> {
        const startedAt = performance.now()
        const isCurrentRequest = () => this.isActiveStreamSession(session)
        const userId = this.getLiveGlobalState().user?.id
        if (!userId)
            throw new Error('Provider runtime requires a signed-in user')
        const model = this.state.providerRuntimeModelId
        if (!model) {
            throw new Error('No model is selected for this AI provider.')
        }
        const provider =
            this.state.providerRuntimeConnections.find(
                (connection) => connection.id === connectionId,
            )?.provider ??
            this.aiChatSettings.config.providerRuntime.connections[connectionId]
                ?.provider
        if (!provider) {
            throw new Error('The selected AI model has no connected provider.')
        }
        const { referenceContentIds } = extractReferencesFromTiptapJSON({
            content: request.editorContentJson.content ?? [],
        })
        const unsavedReferenceIds = new Set(
            request.unsavedReferences?.map(
                (reference) => reference.clientReferenceId,
            ) ?? [],
        )
        const selectedContentIds = this.getAgentSelectedContentIds(request).map(
            (contentId) => {
                const entity = this.resolveContentEntityByAnyId(contentId)
                const targetId = (entity as { target_id?: unknown } | undefined)
                    ?.target_id
                return entity?.type === 'selector' &&
                    typeof targetId === 'string'
                    ? this.normalizeRuntimeReferenceId(targetId)
                    : this.normalizeRuntimeReferenceId(contentId)
            },
        )
        const preparationId = request.userActionId
        const unsubscribePreparationEvents =
            this.deps.bgModules.aiChat.events.listen(
                (rpcEvent: AgentChatBackgroundEvent | RpcEvent) => {
                    const event = (
                        rpcEvent.type === 'RPC_EVENT'
                            ? rpcEvent.args[0]
                            : rpcEvent
                    ) as AgentChatBackgroundEvent
                    if (
                        event.type ===
                            'referencePreparationTranscribingPostVideo' &&
                        event.preparationId === preparationId &&
                        isCurrentRequest()
                    ) {
                        this.setState({
                            transcribingPostVideoPreparationId: preparationId,
                        })
                    }
                },
            )
        // Reference enrichment can persist unsaved sources and transcribe long
        // recordings; never attach the view signal to submitted work.
        const sourcePreparation = await this.deps.bgModules.aiChat
            .prepareProviderRuntimeReferences(
                {
                    preparationId,
                    selectedContentIds,
                    selectedUnsavedReferenceIds: [
                        ...new Set([
                            ...referenceContentIds.filter((id) =>
                                unsavedReferenceIds.has(id),
                            ),
                            ...(request.unsavedReferences ?? [])
                                .filter((reference) => reference.isCurrentPage)
                                .map(
                                    (reference) => reference.clientReferenceId,
                                ),
                        ]),
                    ],
                    unsavedReferences: request.unsavedReferences ?? [],
                    sourceUrls: extractHttpUrls(
                        extractPlainTextFromEditorNode(
                            request.editorContentJson,
                        ),
                    ),
                },
                { timeoutMs: 0 },
            )
            .finally(() => {
                unsubscribePreparationEvents()
                if (
                    this.state.transcribingPostVideoPreparationId ===
                    preparationId
                ) {
                    this.setState({
                        transcribingPostVideoPreparationId: null,
                    })
                }
            })
        const referencesPreparedAt = performance.now()
        if (!this.ensureSessionActiveOrThrowStop(session)) {
            return
        }
        callbacks.onEvent({
            type: 'references',
            references: sourcePreparation.contentEntities,
        })
        const sourcePackets = await this.buildProviderSourcePackets(
            sourcePreparation.sources,
            sourcePreparation.annotations,
        )
        if (!this.ensureSessionActiveOrThrowStop(session)) {
            return
        }
        const executionId = generateUUID()
        const execution = await this.deps.bgModules.aiExecutions.startExecution(
            {
                version: 1,
                sourceEffectsProtocolVersion:
                    AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
                executionId,
                userId,
                taskKind: 'chat',
                conversationRestart: request.conversationRestart,
                input: { type: 'text', text: this.getAgentPrompt(request) },
                instructionProfile: {
                    id: 'memex_ai_chat',
                    version: MEMEX_AI_CHAT_BEHAVIOR_PROFILE_VERSION,
                    instructions: [
                        'Answer as the Memex AI assistant. Use the supplied sources and the available provider-native tools when useful.',
                        AI_CHAT_RESPONSE_VOICE_INSTRUCTIONS,
                        MEMEX_AI_CHAT_BEHAVIOR_INSTRUCTIONS,
                        'For an uncertain or broad Memex library search, use discover_actions and read_action with library.multi_search for lightweight iterative discovery, then use library.inspect_contents only for the selected candidates whose source detail is needed.',
                        'The Memex discover_actions, read_action, and write_action tools are already available directly. Use the tool named by each discovered action card. Do not inspect ALL_TOOLS or use exec to locate them. Supplied full-content Memex source chunks satisfy retrieval, including transcripts; answer directly from them when they contain the requested information. Use the gateway only when additional data or a product action is needed. When a link has no supplied full content, use the Memex gateway to retrieve it before answering. For an already-saved exact URL needing retrieval, prefer library.get_saved_content_by_url. If a Memex lookup is needed, wait for it to complete and ground the answer in the returned data. For missing transcripts, use Memex to retrieve the transcript, and do not use shell commands, browser tools, direct downloads, scraping tools, or third-party transcription as a substitute. If Memex cannot return the requested content, explain that limitation instead of attempting another retrieval method, unless the user explicitly asked for outside research; then follow the outside research rule.',
                        this.aiChatSettings.config.masterPrompt?.trim(),
                    ]
                        .filter(Boolean)
                        .join('\n\n'),
                },
                sourcePackets,
                workspace: { files: [] },
                toolPolicy: { approval: 'writes_and_external' },
                mcpPolicy: { memexGatewayEnabled: true, servers: [] },
                resultContract: { type: 'text' },
                metadata: {
                    memexThreadId: request.threadId,
                    source: 'agent-chat',
                    providerChatSourceEffects: {
                        contentEntityIds: [
                            ...sourcePreparation.contentEntityIds,
                            ...sourcePreparation.selectorContentEntityIds,
                        ],
                        contentProcessingRequestIds:
                            sourcePreparation.contentProcessingRequestIds,
                    },
                    model: createProviderRuntimeModelSelectionValue(
                        provider,
                        model,
                    ),
                    ...(request.thinkingLevel
                        ? { thinkingLevel: request.thinkingLevel }
                        : {}),
                    speed: request.speed ?? 'standard',
                    webSearch: request.includeWebResults !== false,
                },
            },
        )
        const executionStartedAt = performance.now()
        session.providerExecutionId = execution.id
        if (readStreamTermination(session) === 'explicit-stop') {
            await this.cancelExecutionForSession(session, execution.id)
            if (
                session.preservePartialResponse &&
                this.canStoppedSessionUpdateView(session) &&
                request.threadId === this.state.threadId
            ) {
                this.applyAgentStreamMessage({ run: toAgentRun(execution) })
                await callbacks.onExecutionAccepted?.(execution)
            }
            throw new Error(USER_STOPPED_RESPONSE_MESSAGE)
        }
        if (!isCurrentRequest()) {
            return
        }
        this.setActiveProviderExecution(execution)
        this.applyAgentStreamMessage({ run: toAgentRun(execution) })
        await callbacks.onExecutionAccepted?.(execution)
        if (readStreamTermination(session) === 'explicit-stop') {
            await this.cancelExecutionForSession(session, execution.id)
            throw new Error(USER_STOPPED_RESPONSE_MESSAGE)
        }
        if (!isCurrentRequest()) {
            return
        }
        const recordFirstTokenLatency = () => {
            this.deps.services.logger.warn('[AskAI] first_token_latency', {
                executionId: execution.id,
                provider,
                referencePreparationMs: Math.round(
                    referencesPreparedAt - startedAt,
                ),
                executionStartMs: Math.round(
                    executionStartedAt - referencesPreparedAt,
                ),
                elapsedMs: Math.round(performance.now() - startedAt),
            })
        }
        let completed = false
        let canPause = false
        let hasProviderError = false
        let streamedText = ''
        const handleProviderEvent = (
            event: AiExecutionEvent,
        ): 'stop' | void => {
            if (!this.ensureSessionActiveOrThrowStop(session)) {
                return 'stop'
            }
            const agentRunEvent = toAgentRunEvent(execution, event)
            if (agentRunEvent) {
                this.applyAgentStreamMessage({ event: agentRunEvent })
            }
            if (event.type === 'user_message' && event.input.type === 'text') {
                this.addSteeredMessage(String(request.messageId + 1), {
                    id: event.id,
                    text: event.input.text,
                })
                return
            }
            if (event.type === 'reasoning_delta' && event.text) {
                callbacks.onEvent({ type: 'reasoning', content: event.text })
                return
            }
            if (event.type === 'message_delta' && event.text) {
                if (!streamedText) recordFirstTokenLatency()
                streamedText += event.text
                this.setState({ connectionStatus: 'streaming' })
                callbacks.onEvent({ type: 'content', content: event.text })
                return
            }
            if (event.type === 'message_reset') {
                if (streamedText) {
                    streamedText = ''
                    callbacks.onEvent({ type: 'reset' })
                }
                return
            }
            if (event.type === 'message_completed' && event.text) {
                completed = true
                if (!streamedText) {
                    recordFirstTokenLatency()
                    streamedText = event.text
                    callbacks.onEvent({ type: 'content', content: event.text })
                } else if (streamedText !== event.text) {
                    streamedText = event.text
                    callbacks.onEvent({ type: 'reset' })
                    callbacks.onEvent({ type: 'content', content: event.text })
                }
                this.clearActiveProviderExecutionIfMatches(execution.id)
                this.lastAuthFailureProvider = null
                this.setState({ connectionStatus: 'idle' })
                callbacks.onEvent({
                    type: 'complete',
                    threadId: request.threadId,
                    assistantMessageId: request.messageId + 1,
                    nextDraftMessageId: request.messageId + 2,
                    hydratedUserContentEntityIds:
                        sourcePreparation.contentEntityIds,
                    hydratedReferenceIdMap:
                        sourcePreparation.hydratedReferenceIdMap,
                })
                return 'stop'
            }
            if (event.type === 'approval_requested') {
                canPause = true
                this.providerApprovalExecutionIds.set(
                    event.approval.id,
                    execution.id,
                )
                return
            }
            if (event.type === 'input_requested') {
                canPause = true
                callbacks.onEvent({
                    type: 'content',
                    content: event.request.question,
                })
                return
            }
            if (event.type === 'error') {
                hasProviderError = true
                this.clearActiveProviderExecutionIfMatches(execution.id)
                if (event.error.code === AUTHENTICATION_REQUIRED_ERROR_CODE) {
                    this.lastAuthFailureProvider = provider
                }
                callbacks.onEvent({
                    error: event.error.message,
                    ...(event.error.code
                        ? { errorCode: event.error.code }
                        : {}),
                })
                return
            }
            if (event.type === 'completed') {
                completed = true
                this.clearActiveProviderExecutionIfMatches(execution.id)
                this.lastAuthFailureProvider = null
                callbacks.onEvent({
                    type: 'complete',
                    threadId: request.threadId,
                    assistantMessageId: request.messageId + 1,
                    nextDraftMessageId: request.messageId + 2,
                    hydratedUserContentEntityIds:
                        sourcePreparation.contentEntityIds,
                    hydratedReferenceIdMap:
                        sourcePreparation.hydratedReferenceIdMap,
                })
            }
        }
        let streamOutcome: 'completed' | 'interrupted'
        try {
            streamOutcome = await consumeAsyncIterable({
                name: 'aiChatProviderStream',
                iterable: this.deps.bgModules.aiExecutions.streamExecution(
                    execution.id,
                    {},
                    { timeoutMs: 0, signal: session.viewSignal },
                ),
                signal: session.viewSignal,
                deps: this.deps,
                onIterator: (iterator) => {
                    session.providerIterator = iterator
                },
                onItem: handleProviderEvent,
            })
        } finally {
            this.closeProviderIteratorForSession(session)
            this.clearActiveProviderExecutionIfMatches(execution.id)
        }
        if (
            streamOutcome === 'interrupted' ||
            !this.ensureSessionActiveOrThrowStop(session)
        ) {
            if (readStreamTermination(session) === 'explicit-stop') {
                throw new Error(USER_STOPPED_RESPONSE_MESSAGE)
            }
            return
        }
        if (!completed && !canPause && !hasProviderError) {
            callbacks.onEvent({
                error: 'Provider runtime stream ended before a terminal event. Please retry.',
            })
        } else if (!completed && canPause) {
            callbacks.onEvent({
                type: 'complete',
                threadId: request.threadId,
                assistantMessageId: request.messageId + 1,
                nextDraftMessageId: request.messageId + 2,
                hydratedUserContentEntityIds:
                    sourcePreparation.contentEntityIds,
                hydratedReferenceIdMap:
                    sourcePreparation.hydratedReferenceIdMap,
            })
        }
    }

    private async runAgentChat(
        session: ActiveChatStreamSession,
        request: AIChatStreamRequest,
        callbacks: {
            onExecutionAccepted?: (execution: AiExecution) => Promise<void>
            onEvent: (event: AIChatStreamEvent) => void
        },
    ): Promise<void> {
        // Read here, inside performStream, so a missing model shows on the reply.
        const model = this.getSendableChatModelId()
        const connectionWait = await runViewerTask({
            name: 'aiChatResolveProviderConnection',
            signal: session.viewSignal,
            deps: this.deps,
            work: () => this.resolveProviderRuntimeConnectionId(),
        })
        if (connectionWait.kind === 'interrupted') {
            if (readStreamTermination(session) === 'explicit-stop') {
                throw new Error(USER_STOPPED_RESPONSE_MESSAGE)
            }
            return
        }
        await this.runProviderRuntimeChat(
            session,
            { ...request, model },
            connectionWait.value,
            callbacks,
        )
    }

    private buildLoadedAssistantMessageContent(
        message: ChatMessageEntity,
        fallbackReferenceContentEntityIds: string[],
    ): JSONContent | null {
        const markdown = extractAssistantMarkdownForHydration(message)
        const cleanedExistingContent =
            markdown != null && extractStoredReferenceIds(markdown).length === 0
                ? removeThreadWideFallbackReferenceBlock(
                      message.content,
                      fallbackReferenceContentEntityIds,
                  )
                : null
        const shouldRepairLegacyAgentMarkdown =
            message.aiRun != null &&
            markdown != null &&
            hasStoredMarkdownSyntax(markdown) &&
            isPlainTextEditorDocument(message.content)
        if (
            markdown == null ||
            (!isEmptyJsonDoc(message.content) &&
                !shouldRepairLegacyAgentMarkdown)
        ) {
            return cleanedExistingContent
        }

        return this.buildAssistantContentFromMarkdown(markdown)
    }
    private buildAssistantContentFromMarkdown(
        markdown: string,
        promptReferenceIdsByNumber?: ReadonlyMap<number, string>,
    ): JSONContent {
        const canonicalMarkdown = replacePromptReferencesWithStoredTokens(
            markdown,
            {
                getContentIdForRefNumber: (number) =>
                    promptReferenceIdsByNumber?.get(number),
            },
        )
        const hydrate = (node: JSONContent): JSONContent => {
            if (
                node.type === 'memex-inline-reference' &&
                typeof node.attrs?.contentId === 'string'
            ) {
                this.ensureReferenceCounterForRenderedContentId(
                    node.attrs.contentId,
                )
                const runtime = buildReferenceRuntime(
                    { contentId: node.attrs.contentId },
                    'assistant',
                    this.deps.globalLogic,
                    this.deps.services.runtimeConfig,
                    'settled',
                    undefined,
                )
                return {
                    ...node,
                    attrs: {
                        ...runtime.attrs,
                        referenceType: runtime.referenceType,
                        renderType: 'small',
                    },
                }
            }
            return node.content
                ? { ...node, content: node.content.map(hydrate) }
                : node
        }
        const content =
            convertMarkdownToEditorContent(canonicalMarkdown).map(hydrate)
        return {
            type: 'doc',
            content: content.length ? content : [{ type: 'paragraph' }],
        }
    }

    private hydrateLoadedAssistantMessages(
        messages: ChatMessageEntity[],
        fallbackReferenceContentEntityIds: string[],
    ): ChatMessageEntity[] {
        let didHydrateMessage = false
        const hydratedMessages = messages.map((message) => {
            const content = this.buildLoadedAssistantMessageContent(
                message,
                fallbackReferenceContentEntityIds,
            )
            if (content == null) {
                return message
            }

            didHydrateMessage = true
            return {
                ...message,
                content,
            }
        })

        return didHydrateMessage ? hydratedMessages : messages
    }

    restoreUserMessageFromStoredContent(
        messageId: number,
        editorRef?: MemexEditorRef | null,
    ): void {
        const message = this.state.messages.find((msg) => msg.id === messageId)
        if (
            message?.llmMessage?.role !== 'user' ||
            isEmptyJsonDoc(message.content)
        ) {
            return
        }

        const editor =
            editorRef ??
            this.deps.globalLogic.getEditor(
                this.getEditorCacheId(messageId.toString()),
            )
        if (!editor) {
            return
        }

        if (
            JSON.stringify(editor.getEditorJSONState()) ===
            JSON.stringify(message.content)
        ) {
            return
        }

        editor.setContent(message.content)
    }

    constructor(
        deps: AIChatLogicIdentityDependencies & {
            initialInputs: AIChatLogicProps
        },
    ) {
        const props = deps.initialInputs
        const initialEmptyMessage: ChatMessageEntity = {
            id: 1,
            content: EMPTY_DOC,
        }
        const messages = [initialEmptyMessage]
        const hasBootstrappedProviderConnection = (
            deps.globalLogic.plugins.settings.state.settings?.aiChat.config
                .aiProviderConnections ??
            SETTINGS_CONFIG.aiChat.config.aiProviderConnections
        ).some((connection) => connection.status === 'connected')
        super({
            deps,
            initialState: {
                initializeState: 'pristine',
                initializeError: null,
                deleteThreadState: 'pristine',
                deleteThreadError: null,
                shareCreationState: 'pristine',
                shareCreationError: null,
                sharedThreadLinksLoadState: 'success',
                sharedThreadLinksLoadError: null,
                debugAskAIEnabled: isAskAIGlobalDebugOverrideEnabled(),
                loadState: 'pristine',
                sendMessageError: null,
                threadLoadState: 'pristine',
                threadLoadError: null,
                streamingStage: null,
                referencePersistenceState: 'pristine',
                referencePersistenceLastError: null,
                referencePersistenceStats: null,
                transcribingPostVideoPreparationId: null,
                threadId: props.agentSessionId,
                threadTimelineKey: props.agentSessionId ?? 'new-thread:0',
                loadingThreadId: undefined,
                draftEditorGeneration: 0,
                messages,
                referenceCounter: 1,
                mode: 'fast',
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
                threadHistorySidebarMode: 'locked',
                threadHistorySidebarAvailableWidth: 0,
                threadComposerOverlayHeight: 0,
                threadHistoryMenu: null,
                threads: [],
                deletingThreadId: undefined,
                editModes: { 1: 'edit' },
                isSearchOpen: { 1: false },
                isTagPickerOpen: { 1: false },
                isCopyMenuOpen: { 1: false },
                existingReferenceIds: [],
                missingReferenceIds: [],
                referenceMap: {},
                isModelPickerOpen: false,
                isModelAccessSetupOpen: false,
                pendingModelAccessSelectionId: null,
                availableModelsLoadState: 'pristine',
                availableModels: [],
                availableModelsLoadError: null,
                providerRuntimeModelsLoadState: 'pristine',
                providerRuntimeModels: [],
                providerRuntimeConnections: [],
                providerRuntimeModelsByConnectionId: {},
                providerRuntimeModelsLoadError: null,
                providerRuntimeConnectionState:
                    hasBootstrappedProviderConnection
                        ? 'configured'
                        : 'unknown',
                modelSearchQuery: '',
                showOnlyFreeModels: false,
                openRouterKeyDraft: '',
                openRouterKeySaveState: 'pristine',
                openRouterKeySaveError: null,
                openRouterKeyMutationResult: null,
                openRouterKeyOptimisticStatus: null,
                savingModelIds: [],
                modelPreferenceError: null,
                responseNotesByMessageId: {},
                targetMessageId: undefined,
                authGateState: deriveAIChatAuthGateState(
                    deps.globalLogic.state,
                ),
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
            },
            plugins: {
                confirmation: () => new ConfirmationDialogLogic({}),
                voiceInputs: () =>
                    new EditorVoiceInputCollectionLogic({
                        globalReader: deps.globalLogic.reader,
                        bgModules: deps.bgModules,
                    }),
                threadHistory: () =>
                    new ThreadHistoryLogic({ bgModules: deps.bgModules }),
            },
        })
    }

    syncAuthGateFromGlobalState(
        globalState: Parameters<
            typeof deriveAIChatAuthGateState
        >[0] = this.getLiveGlobalState(),
    ): void {
        const authGateState = deriveAIChatAuthGateState(globalState)
        if (this.state.authGateState === authGateState) {
            return
        }

        this.setState({ authGateState })
    }

    private releaseChatView(): void {
        this.detachActiveStream()
        this.plugins.voiceInputs.cancelRecordings()
        if (this.highlightedMessageTimer) {
            clearTimeout(this.highlightedMessageTimer)
            this.highlightedMessageTimer = undefined
        }
        if (this.agentActivityClock != null) {
            cancelAnimationFrame(this.agentActivityClock)
            this.agentActivityClock = null
        }
    }

    protected async onCleanup() {
        this.releaseChatView()
        this.unobserveChatSurfaceResize?.()
        this.unobserveChatSurfaceResize = undefined
        this.unobserveThreadComposerOverlayResize?.()
        this.unobserveThreadComposerOverlayResize = undefined
    }

    protected async onInitialize() {
        const signal = this.signal
        if (signal !== this.requestOwner) {
            this.requestOwner = signal
            this.threadRequest = new LatestRequest(signal)
            this.availableModelsRequest = new LatestRequest(signal)
            this.sharedThreadLinksRequest = new LatestRequest(signal)
        }
        // Reconcile viewer-only streaming flags if cleanup detached a stream
        // while the Logic was closed and unable to commit setState.
        if (
            this.activeStreamSession == null &&
            (this.state.isStreaming ||
                this.state.activeRunSupportsSteering ||
                this.state.streamingMarkdown != null ||
                this.state.streamingReasoning != null ||
                this.state.streamingStage != null)
        ) {
            this.setState({
                isStreaming: false,
                activeRunSupportsSteering: false,
                streamingMarkdown: null,
                streamingReasoning: null,
                streamingStage: null,
                ...(this.state.loadState === 'running'
                    ? { loadState: 'pristine' }
                    : {}),
            })
        }
        this.syncAgentActivityClock(this.state)
        this.applyChatInputs(this.currentInputs)
        // The dashboard defers the settings refresh, which brings the live AI
        // provider connections, until an AI surface opens.
        void this.deps.globalLogic.plugins.settings.refreshDeferredSettings()
        if (this.currentInputs.disableThreadBootstrap) {
            return
        }
        this.initializePromise = this.executeTask('initialize', async () => {
            try {
                await this.initializeAIChat()
            } catch (error) {
                this.setState({
                    loadState: 'error',
                    threadLoadState: 'error',
                    threadLoadError:
                        error instanceof Error ? error.message : String(error),
                })
                throw error
            }
        })
        await this.initializePromise
        if (
            !signal.aborted &&
            this.currentInputs.controlledThreadHistorySidebarIsOpen === true &&
            this.plugins.threadHistory.state.sections.allChats.loadState ===
                'pristine'
        ) {
            this.fetchAllThreads()
        }
    }

    private async initializeAIChat() {
        const signal = this.signal
        const threadId =
            this.state.threadId || this.currentInputs.agentSessionId
        // The debug preference only turns on debug logs, so the model and
        // thread setup below do not wait for it.
        void this.deps.bgModules.aiChat.isDebugAskAIEnabled().then(
            (persistedDebugAskAIEnabled) => {
                if (signal.aborted) return
                this.setState({
                    debugAskAIEnabled:
                        persistedDebugAskAIEnabled ||
                        isAskAIGlobalDebugOverrideEnabled(),
                })
                if (this.isDebugAskAIEnabled) {
                    this.deps.services.logger.debug(
                        '[AskAI][ai-chat-logic] initialize:start',
                        {
                            threadId: this.state.threadId,
                            agentSessionId: this.currentInputs.agentSessionId,
                            disableThreadBootstrap:
                                this.currentInputs.disableThreadBootstrap,
                            messages: this.state.messages.map((message) => ({
                                id: message.id,
                                role: message.llmMessage?.role ?? 'draft',
                            })),
                        },
                    )
                }
            },
            (error: unknown) => {
                if (signal.aborted) return
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Failed to load Ask AI debug preference',
                        errorClass: 'yellow',
                    },
                })
            },
        )
        this.syncAuthGateFromGlobalState()

        this.listen(this.currentInputs.events, async (event: ExtUIEvent) => {
            if (event.type === 'newAgentChatSession') {
                if (event.skipConfirmation) {
                    await this.createNewThread()
                } else {
                    await this.createNewThreadWithConfirmation()
                }
            }
            if (event.type === 'sendAgentChatMessage') {
                void (async () => {
                    if (event.providerRuntimeConnectionId) {
                        this.setState({
                            threadRuntime: 'provider',
                            selectedModelSource: {
                                type: 'provider_runtime',
                                connectionId: event.providerRuntimeConnectionId,
                            },
                            providerRuntimeConnectionId:
                                event.providerRuntimeConnectionId,
                            providerRuntimeModelId: undefined,
                        })
                    }
                    await this.sendMessage(1, {
                        bypassAuthGate: event.bypassAuthGate,
                        bypassClientActionGate: event.bypassClientActionGate,
                    })
                })().catch((error) =>
                    this.handleSendMessageError(
                        error,
                        'Agent chat send message event failed',
                    ),
                )
            }
            if (
                (event.type === 'openRoute' ||
                    event.type === 'dashboardRouteRequested') &&
                event.route === 'agent-chat' &&
                (event.agentSessionId || event.threadId)
            ) {
                this.loadThread(event.agentSessionId ?? event.threadId!, {
                    targetMessageId: event.messageId,
                })
            }
            if (
                event.type === 'sidebarOpen' &&
                event.route === 'agent-chat' &&
                (event.agentSessionId || event.threadId)
            ) {
                this.loadThread(event.agentSessionId ?? event.threadId!, {
                    targetMessageId: event.messageId,
                })
            }
        })

        if (this.currentInputs.sharedThreadEntities?.length) {
            await this.applyLoadedThreadEntities({
                entities: this.currentInputs.sharedThreadEntities,
                readOnly: this.currentInputs.readOnly === true,
            })
            return
        }

        if (this.currentInputs.disableThreadBootstrap) {
            await this.loadModelsForCurrentRuntime({ cachedOnly: true })
            return
        }

        if (threadId) {
            await this.loadThread(threadId)
            return
        }

        await this.loadModelsForCurrentRuntime({
            connectionsFromSettings: true,
        })
    }

    private async loadModelsForCurrentRuntime(
        options: {
            cachedOnly?: boolean
            connectionsFromSettings?: boolean
        } = {},
    ): Promise<void> {
        const signal = this.signal
        if (AIChatLogic.usesProviderNativeModelSelector) {
            try {
                // The settings refresh that onInitialize started brings the
                // live provider connections; waiting for it here replaces a
                // second provider/connections request.
                const settingsConnections = options.connectionsFromSettings
                    ? this.deps.globalLogic.plugins.settings.refreshDeferredSettings()
                    : undefined
                if (
                    this.state.threadRuntime == null &&
                    !this.hasExplicitChatModelSelection
                ) {
                    await Promise.all([
                        !options.cachedOnly ||
                        this.state.defaultChatSelection === undefined
                            ? this.resolveDefaultChatSelection()
                            : undefined,
                        settingsConnections,
                    ])
                    if (signal.aborted) return
                    const defaultSelection = this.state.defaultChatSelection
                    if (defaultSelection) {
                        // Seeds the model discovery below so the picker and
                        // the send path both use the runtime's selection.
                        this.setState({
                            providerRuntimeConnectionId:
                                defaultSelection.connectionId,
                            providerRuntimeModelId:
                                defaultSelection.modelId ?? undefined,
                        })
                    }
                }
                await settingsConnections
                if (signal.aborted) return
                await this.loadProviderRuntimeModels(
                    this.state.threadRuntime === 'provider'
                        ? this.state.providerRuntimeConnectionId
                        : undefined,
                    options,
                )
                const selectedSource = this.resolveConfiguredModelSource()
                this.setState({
                    providerRuntimeConnectionState: selectedSource
                        ? 'configured'
                        : 'unconfigured',
                    ...(!selectedSource && this.state.threadRuntime == null
                        ? {
                              providerRuntimeModelsLoadError:
                                  this.state.providerRuntimeModelsLoadError ??
                                  this.unavailableChatModelMessage,
                          }
                        : {}),
                })
                if (
                    !options.cachedOnly &&
                    selectedSource &&
                    this.state.threadRuntime == null &&
                    (this.aiChatSettings.config.selectedModelSource?.type !==
                        selectedSource.type ||
                        (selectedSource.type === 'provider_runtime' &&
                            this.aiChatSettings.config.selectedModelSource
                                ?.type === 'provider_runtime' &&
                            this.aiChatSettings.config.selectedModelSource
                                .connectionId !== selectedSource.connectionId))
                ) {
                    await this.updateAIChatConfig({
                        selectedModelSource: selectedSource,
                    })
                }
            } catch {
                // The selector displays the discovery error; sending remains blocked.
            }
            return
        }

        this.setState({
            availableModels: [],
            availableModelsLoadState: 'pristine',
            availableModelsLoadError: null,
        })
        const metadata = this.loadSelectedModelMetadata()
        if (!options.cachedOnly) await metadata
    }

    private async waitForInitialization(): Promise<void> {
        if (this.initializePromise) {
            await this.initializePromise
        }
    }

    async syncSharedThreadEntities(params: {
        entities: ContentEntity[]
        readOnly: boolean
    }): Promise<void> {
        this.detachActiveStream()
        await this.applyLoadedThreadEntities({
            entities: params.entities,
            readOnly: params.readOnly,
        })
    }

    private getCurrentPageContentId(): string | undefined {
        const rawCurrentContentEntity =
            (this.deps.globalLogic.state.currentContentEntity as unknown) ??
            (this.getLiveGlobalState().currentContentEntity as unknown)

        return (
            resolveCurrentContentEntity(this.deps.globalLogic.state)?.id ??
            resolveCurrentContentEntity(this.getLiveGlobalState())?.id ??
            (typeof rawCurrentContentEntity === 'string'
                ? rawCurrentContentEntity
                : typeof rawCurrentContentEntity === 'object' &&
                    rawCurrentContentEntity != null &&
                    'id' in rawCurrentContentEntity &&
                    typeof rawCurrentContentEntity.id === 'string'
                  ? rawCurrentContentEntity.id
                  : undefined)
        )
    }

    private getCurrentPageThreadHistoryContentId(): string | undefined {
        const candidateStates = [
            this.deps.globalLogic.state,
            this.getLiveGlobalState(),
        ]

        for (const state of candidateStates) {
            const currentContentEntity =
                resolveCurrentContentEntityWithFallback(state)
            if (currentContentEntity != null) {
                return currentContentEntity.type === 'selector'
                    ? undefined
                    : currentContentEntity.id
            }
        }

        return this.getCurrentPageContentId()
    }

    private getUsableEntityTitle(
        entity: ContentEntity | undefined,
    ): string | undefined {
        const title = (
            entity as (ContentEntity & { title?: string | null }) | undefined
        )?.title
        if (typeof title !== 'string') {
            return undefined
        }
        const trimmedTitle = title.trim()
        return trimmedTitle.length > 0 ? trimmedTitle : undefined
    }

    private ensureCurrentPageReferenceTitleInCache(contentId: string): void {
        // The mobile sidebar view is a Memex page next to the page it works on.
        const externalPage = this.deps.globalLogic.getExternalCurrentPage()
        const documentTitle = normalizeCurrentPageTitle(
            externalPage?.title ?? document.title,
        )
        const pageUrl = externalPage?.url ?? window.location.href
        if (documentTitle.length === 0) {
            return
        }

        const sharedState = this.deps.globalLogic.state
        const cachedEntity = sharedState.contentEntities[contentId]
        if (this.getUsableEntityTitle(cachedEntity)) {
            return
        }

        if (cachedEntity) {
            this.deps.globalLogic.addContentEntitiesToCache([
                {
                    ...cachedEntity,
                    title: documentTitle,
                } as ContentEntity,
            ])
            return
        }

        const currentContentEntity =
            resolveCurrentContentEntity(sharedState) ??
            resolveCurrentContentEntity(this.getLiveGlobalState())
        if (
            currentContentEntity != null &&
            getEntityLookupIds(currentContentEntity).includes(contentId)
        ) {
            this.deps.globalLogic.addContentEntitiesToCache([
                {
                    ...currentContentEntity,
                    id: contentId,
                    title: documentTitle,
                } as ContentEntity,
            ])
            return
        }

        this.deps.globalLogic.addContentEntitiesToCache([
            {
                id: contentId,
                type: 'web',
                title: documentTitle,
                url: pageUrl,
                normalized_url: pageUrl,
                created_at: Date.now(),
                updated_at: Date.now(),
            } satisfies PageEntity,
        ])
    }

    dismissSendMessageError = (): void => {
        if (this.state.sendMessageError == null) return
        this.setState({ sendMessageError: null })
    }

    handleSendMessageError(
        error: unknown,
        context: string = 'AI chat send message failure',
    ) {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context,
                errorClass: 'red',
            },
        })
        const message = error instanceof Error ? error.message : String(error)
        const agentChat =
            this.state.connectionStatus === 'starting' && this.state.run == null
                ? {
                      ...getAgentChatState(this.state),
                      connectionStatus: 'error' as const,
                  }
                : getAgentChatState(this.state)
        this.syncAgentActivityClock(agentChat)
        emitErrorToContentScript({
            logger: this.deps.services.logger,
            events: this.currentInputs.events,
            message: `Failed to send AI chat message: ${message}`,
        })
        this.resetComposerInstantExecute()
        // A send that failed after its reply placeholder was added shows the
        // failure on that reply, as performStream does, instead of an empty row.
        const messages = [...this.state.messages]
        const placeholderIndex = messages.length - 2
        const placeholder = messages[placeholderIndex]
        const hasReplyPlaceholder =
            placeholder != null && placeholder.llmMessage == null
        if (hasReplyPlaceholder) {
            const errorCode =
                error != null && typeof error === 'object'
                    ? ((error as { errorCode?: unknown; code?: unknown })
                          .errorCode ??
                      (error as { errorCode?: unknown; code?: unknown }).code)
                    : undefined
            messages[placeholderIndex] = {
                ...placeholder,
                content: EMPTY_DOC,
                llmMessage: { role: 'assistant', content: '' },
                error: message,
                ...(typeof errorCode === 'string' ? { errorCode } : {}),
            }
        }
        this.setState({
            isStreaming: false,
            loadState: 'error',
            sendMessageError: hasReplyPlaceholder ? null : message,
            streamingStage: null,
            ...getAgentChatState(agentChat),
            ...(hasReplyPlaceholder ? { messages } : {}),
        })
    }

    private normalizeRuntimeReferenceId(
        referenceId: ContentEntity['id'],
    ): ContentEntity['id'] {
        const resolved = this.resolveContentEntityByAnyId(referenceId)
        return resolved ? getRuntimeReferenceIdForEntity(resolved) : referenceId
    }

    private cacheContentEntities(entities: ContentEntity[]): void {
        if (entities.length === 0) {
            return
        }

        this.deps.globalLogic.addContentEntitiesToCache(entities)
        const contentEntities = { ...this.getLiveGlobalState().contentEntities }
        for (const entity of entities) {
            for (const lookupId of getEntityLookupIds(entity)) {
                contentEntities[lookupId] = entity
            }
        }
        this.deps.globalLogic.replaceContentEntityCache(contentEntities)
    }

    private getReferenceCounterForAnyId(
        referenceId: ContentEntity['id'],
    ): number | undefined {
        const runtimeReferenceId = this.normalizeRuntimeReferenceId(referenceId)
        const directCounter = this.state.referenceMap[runtimeReferenceId]
        if (
            typeof directCounter === 'number' &&
            Number.isFinite(directCounter)
        ) {
            return directCounter
        }

        const aliasedCounter = this.externalReferenceCounters[referenceId]
        return typeof aliasedCounter === 'number' &&
            Number.isFinite(aliasedCounter)
            ? aliasedCounter
            : undefined
    }

    private ensureReferenceCounterForRenderedContentId(
        referenceId: ContentEntity['id'],
    ): number {
        const runtimeReferenceId = this.normalizeRuntimeReferenceId(referenceId)
        const existingCounter = this.state.referenceMap[runtimeReferenceId]

        if (
            typeof existingCounter === 'number' &&
            Number.isFinite(existingCounter)
        ) {
            return existingCounter
        }

        const nextCounter =
            Object.values(this.state.referenceMap).reduce(
                (max, value) =>
                    Number.isFinite(value) ? Math.max(max, value) : max,
                0,
            ) + 1

        this.setState({
            referenceMap: {
                ...this.state.referenceMap,
                [runtimeReferenceId]: nextCounter,
            },
            referenceCounter: Math.max(
                this.state.referenceCounter,
                nextCounter,
            ),
        })

        return nextCounter
    }

    private convertStoredMessageToPromptMessage(params: {
        llmMessage: OpenRouterMessage
        referenceMap: Record<ContentEntity['id'], number>
    }): OpenRouterMessage {
        let nextCounter = getInitialReferenceCounter(params.referenceMap)
        const getOrAssignRefNumber = (contentId: string): number => {
            const existing = params.referenceMap[contentId]
            if (typeof existing === 'number' && Number.isFinite(existing)) {
                return existing
            }

            nextCounter += 1
            params.referenceMap[contentId] = nextCounter
            return nextCounter
        }

        const convertText = (text: string) =>
            replaceStoredTokensWithPromptReferences(text, {
                getOrAssignRefNumber,
            })

        if (typeof params.llmMessage.content === 'string') {
            return {
                ...params.llmMessage,
                content: convertText(params.llmMessage.content),
            }
        }

        if (!Array.isArray(params.llmMessage.content)) {
            return params.llmMessage
        }

        return {
            ...params.llmMessage,
            content: params.llmMessage.content.map((part) =>
                part?.type === 'text' && typeof part.text === 'string'
                    ? { ...part, text: convertText(part.text) }
                    : part,
            ),
        }
    }

    private assertLoadedMessageContent(messages: ChatMessageEntity[]): void {
        const invalidUserMessage = messages.find(
            (message) =>
                message.llmMessage?.role === 'user' &&
                isEmptyJsonDoc(message.content),
        )

        if (!invalidUserMessage) {
            return
        }

        throw new Error(
            `Loaded thread message ${invalidUserMessage.id} is missing persisted user content`,
        )
    }

    async loadThread(
        threadId: string,
        options?: {
            setActiveThread?: boolean
            targetMessageId?: number
        },
    ) {
        const { targetMessageId } = options ?? {}
        if (threadId === this.state.threadId && this.state.isStreaming) {
            if (targetMessageId != null) {
                this.setState({ targetMessageId })
            }
            return
        }

        const pendingMessages: ChatMessageEntity[] = [
            {
                id: 1,
                content: EMPTY_DOC,
            },
        ]

        this.currentInputs.onAgentSessionChange?.(threadId)
        if (!threadId) {
            throw new Error('No thread ID found to load')
        }

        const signal = this.threadRequest.start()
        this.detachActiveStream()

        this.messageEditSnapshots.clear()
        this.lastAuthFailureProvider = null
        this.resetComposerInstantExecute()
        this.setState({
            threadId,
            threadTimelineKey: threadId,
            messages: pendingMessages,
            editModes: initializeEditModes(pendingMessages),
            isSearchOpen: initializeSearchStates(pendingMessages),
            isTagPickerOpen: initializeTagPickerStates(pendingMessages),
            isCopyMenuOpen: initializeCopyMenuStates(pendingMessages),
            responseNotesByMessageId: {},
            reasoningByMessageId: {},
            steeredMessagesByMessageId: {},
            existingReferenceIds: [],
            missingReferenceIds: [],
            referenceMap: {},
            referenceCounter: 1,
            queuedFollowUpMessages: [],
            editingQueuedFollowUpId: null,
            showAllQueuedFollowUps: false,
            showThreadHistory: false,
            sendMessageError: null,
            threadLoadState: 'running',
            threadLoadError: null,
            loadingThreadId: threadId,
            targetMessageId,
            ...getAgentChatState(createInitialAgentChatState()),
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
        })

        // Loading a different thread can reuse shared AI chat editor ids,
        // so clear any active editor selection before restored content syncs.
        this.deps.globalLogic.setActiveEditorId?.(null)

        try {
            const entities = await this.getAgentChatThread(threadId)
            if (signal.aborted) {
                return
            }

            if (!entities) {
                this.setState({
                    threadId,
                    threadLoadState: 'error',
                    threadLoadError: 'Thread not found.',
                    loadingThreadId: undefined,
                })
                return
            }

            const thread = entities.find(
                (entity): entity is ChatThreadEntity =>
                    entity.type === 'chatThread',
            )
            const ownerUserId =
                typeof thread?.user_id === 'string' ? thread.user_id : null
            const currentUserId = this.getLiveGlobalState().user?.id
            const readOnly =
                ownerUserId != null &&
                typeof currentUserId === 'string' &&
                ownerUserId !== currentUserId
            this.readOnlyLoadedThreadId =
                readOnly && thread != null ? thread.id : null

            await this.applyLoadedThreadEntities({
                entities,
                targetMessageId,
                loadingThreadId: undefined,
                readOnly,
            })
        } catch (error) {
            if (signal.aborted) {
                return
            }

            this.deps.services.logger.error('Failed to load thread', { error })
            const errorMessage =
                error instanceof Error ? error.message : String(error)
            this.setState({
                threadId,
                threadLoadState: 'error',
                threadLoadError: errorMessage,
                loadingThreadId: undefined,
            })
        }
    }

    fetchAllThreads() {
        if (this.currentInputs.readOnly) {
            return
        }
        this.setState({ deleteThreadError: null })
        this.plugins.threadHistory.reload({
            currentPageContentId:
                this.currentInputs.displayContext === 'sidebar'
                    ? this.getCurrentPageThreadHistoryContentId()
                    : undefined,
        })
    }

    showThreadHistory() {
        if (this.currentInputs.readOnly) {
            return
        }
        this.setState({
            showThreadHistory: true,
            isThreadHistorySidebarOpen: true,
        })
        this.fetchAllThreads()
    }

    previewThreadHistorySidebarOverlay = () => {
        if (
            this.currentInputs.readOnly ||
            (this.state.showThreadHistory &&
                this.state.isThreadHistorySidebarOpen &&
                this.state.threadHistorySidebarMode === 'overlay')
        ) {
            return
        }

        this.setState({
            showThreadHistory: true,
            isThreadHistorySidebarOpen: true,
            threadHistorySidebarMode: 'overlay',
        })
        this.fetchAllThreads()
    }

    lockThreadHistorySidebar = () => {
        if (this.currentInputs.readOnly) {
            return
        }

        this.setState({
            showThreadHistory: true,
            isThreadHistorySidebarOpen: true,
            threadHistorySidebarMode: 'locked',
        })
        this.fetchAllThreads()
    }

    closeThreadHistorySidebarOverlayPreview = () => {
        if (
            this.state.threadHistorySidebarMode !== 'overlay' ||
            !this.state.isThreadHistorySidebarOpen
        ) {
            return
        }

        this.setState({
            showThreadHistory: false,
            isThreadHistorySidebarOpen: false,
        })
    }

    hideThreadHistorySidebar = () => {
        this.setState({
            showThreadHistory: false,
            isThreadHistorySidebarOpen: false,
        })
    }

    toggleThreadHistorySidebar = () => {
        if (this.currentInputs.readOnly) {
            return
        }

        const nextIsOpen = !this.state.isThreadHistorySidebarOpen
        this.setState({
            showThreadHistory: nextIsOpen,
            isThreadHistorySidebarOpen: nextIsOpen,
        })

        if (nextIsOpen) {
            this.fetchAllThreads()
        }
    }

    toggleThreadHistorySidebarMode = () => {
        this.setState({
            threadHistorySidebarMode:
                this.state.threadHistorySidebarMode === 'overlay'
                    ? 'locked'
                    : 'overlay',
        })
    }

    setThreadHistorySidebarAvailableWidth = (width: number) => {
        const normalizedWidth = Math.max(0, Math.round(width))
        if (this.state.threadHistorySidebarAvailableWidth === normalizedWidth) {
            return
        }

        this.setState({
            threadHistorySidebarAvailableWidth: normalizedWidth,
        })
    }

    deleteThread = async (threadId: string): Promise<void> => {
        if (
            this.currentInputs.readOnly ||
            this.state.deleteThreadState === 'running'
        ) {
            return
        }

        await this.executeTask('deleteThread', async () => {
            if (
                !(await this.plugins.confirmation.request(
                    'Do you really want to delete this chat?',
                )) ||
                this.signal.aborted
            ) {
                return
            }
            this.plugins.threadHistory.hideThreadDuringDeletion(threadId)
            this.setState({ deletingThreadId: threadId })

            try {
                await this.deleteAgentChatThread(threadId)
                if (this.signal.aborted) return
                this.plugins.threadHistory.removeThread(threadId)

                if (this.state.threadId === threadId) {
                    try {
                        await this.createNewThread()
                    } catch (error) {
                        this.deps.bgModules.errorHandling.events.emitDetached({
                            type: 'captureError',
                            error,
                            options: {
                                context: 'Open a new chat after deletion',
                                errorClass: 'red',
                            },
                        })
                        throw error
                    }
                    if (this.signal.aborted) return
                }
            } catch (error) {
                this.deps.services.logger.error('Failed to delete thread', {
                    error,
                })
                throw new Error(
                    error instanceof Error
                        ? error.message
                        : 'Failed to delete chat',
                )
            } finally {
                this.plugins.threadHistory.hideThreadDuringDeletion(undefined)
                if (this.state.deletingThreadId === threadId) {
                    this.setState({ deletingThreadId: undefined })
                }
            }
        })
    }

    generateThreadId() {
        return generateUUID()
    }

    private getResponseNoteTargetContentId(): ContentEntity['id'] | null {
        const currentContentId = this.getCurrentPageContentId()
        if (currentContentId) {
            this.ensureCurrentPageReferenceTitleInCache(currentContentId)
            return currentContentId
        }

        return this.state.threadId ?? null
    }

    private buildNoteContentFromMessage(
        message: ChatMessageEntity,
    ): JSONContent {
        const content = this.getMessageContentForCopy(message)
        if (typeof content === 'string') {
            return {
                type: 'doc',
                content: convertMarkdownToEditorContent(content),
            }
        }

        const clonedContent = JSON.parse(JSON.stringify(content)) as JSONContent
        if (clonedContent.type === 'doc') {
            return clonedContent
        }

        return {
            type: 'doc',
            content: [clonedContent],
        }
    }

    private prepareResponseNoteContentForSave(params: {
        content: JSONContent
    }): JSONContent {
        return normalizeResponseNoteReferenceBlocks(params.content)
    }

    createNoteFromMessage = async (
        messageId: ChatMessageEntity['id'],
    ): Promise<void> => {
        const message = this.state.messages.find((m) => m.id === messageId)
        if (message?.llmMessage?.role !== 'assistant') {
            return
        }

        const existingNote = this.state.responseNotesByMessageId[messageId]
        if (existingNote != null) {
            return
        }

        const targetContentId = this.getResponseNoteTargetContentId()
        if (!targetContentId) {
            this.currentInputs.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'No content found to attach this note to.',
            })
            return
        }

        const noteId = generateUUID()
        const noteContent = this.prepareResponseNoteContentForSave({
            content: this.buildNoteContentFromMessage(message),
        })
        this.setState({
            responseNotesByMessageId: {
                ...this.state.responseNotesByMessageId,
                [messageId]: { noteId, targetContentId },
            },
        })

        try {
            await this.deps.globalLogic.saveNoteToPage(
                noteContent,
                targetContentId,
                noteId,
                false,
            )
        } catch (error) {
            const { [messageId]: _failedNote, ...remainingNotes } =
                this.state.responseNotesByMessageId
            this.setState({ responseNotesByMessageId: remainingNotes })
            throw error
        }
    }

    openOrCreateResponseNote(
        messageId: ChatMessageEntity['id'],
        hasResponseNote: boolean,
    ): void {
        if (hasResponseNote) {
            this.openResponseNote(messageId)
            return
        }

        void this.createNoteFromMessage(messageId)
    }

    openResponseNote = (messageId: ChatMessageEntity['id']): void => {
        const note = this.state.responseNotesByMessageId[messageId]
        if (note == null) {
            return
        }

        if (this.currentInputs.displayContext === 'dashboard') {
            this.currentInputs.events.emitDetached({
                type: 'showNotes',
                contentEntityId: note.targetContentId,
                initialEditNoteId: note.noteId,
            })
            return
        }

        this.currentInputs.events.emitDetached({
            type: 'sidebarOpen',
            tab: 'notes',
            forceOpen: true,
            initialEditNoteId: note.noteId,
            notesContentEntityId: note.targetContentId,
        })
    }

    hideThreadHistory() {
        this.setState({
            showThreadHistory: false,
            isThreadHistorySidebarOpen: false,
        })
    }

    get isNewThreadDisabled(): boolean {
        return this.getIsNewThreadDisabledFor(this.liveViewSource())
    }

    getIsNewThreadDisabledFor(src: AIChatViewSourceSnapshot): boolean {
        return this.isBlankFreshDraftThread(src)
    }

    get shouldConfirmNewThreadCreation(): boolean {
        return this.hasNonEmptyDraftInput()
    }

    async createNewThreadWithConfirmation(): Promise<void> {
        if (this.currentInputs.readOnly) {
            return
        }

        if (this.isNewThreadDisabled) {
            return
        }

        if (
            this.shouldConfirmNewThreadCreation &&
            !(await this.plugins.confirmation.request({
                title: 'Discard draft',
                description: 'Start a new chat and discard the current draft?',
                confirmLabel: 'Discard',
            }))
        ) {
            return
        }

        await this.createNewThread()
    }

    async createNewThread() {
        if (this.currentInputs.readOnly) {
            return
        }

        if (this.isDebugAskAIEnabled) {
            this.deps.services.logger.debug(
                '[AskAI][ai-chat-logic] createNewThread:start',
                {
                    currentThreadId: this.state.threadId,
                    agentSessionId: this.currentInputs.agentSessionId,
                    draftEditorGeneration: this.state.draftEditorGeneration,
                    messages: this.state.messages.map((message) => ({
                        id: message.id,
                        role: message.llmMessage?.role ?? 'draft',
                    })),
                },
            )
        }
        this.detachActiveStream()
        this.readOnlyLoadedThreadId = null
        this.messageEditSnapshots.clear()
        this.lastAuthFailureProvider = null

        const initialEmptyMessage: ChatMessageEntity = {
            id: 1,
            content: EMPTY_DOC,
        }

        const draftEditorId = this.getEditorCacheId('1')
        if (this.getLiveGlobalState().activeEditorId === draftEditorId) {
            this.deps.globalLogic.setActiveEditorId(null)
        }

        this.currentInputs.onAgentSessionChange?.(undefined)
        if (this.isDebugAskAIEnabled) {
            this.deps.services.logger.debug(
                '[AskAI][ai-chat-logic] createNewThread:setState',
                {
                    draftEditorGenerationBefore:
                        this.state.draftEditorGeneration,
                    draftEditorGenerationAfter:
                        this.state.draftEditorGeneration + 1,
                },
            )
        }

        const messages = [initialEmptyMessage]
        this.resetComposerInstantExecute()
        this.setState({
            loadState: 'pristine',
            sendMessageError: null,
            threadLoadState: 'pristine',
            threadLoadError: null,
            streamingStage: null,
            referencePersistenceState: 'pristine',
            referencePersistenceLastError: null,
            referencePersistenceStats: null,
            threadId: undefined,
            threadTimelineKey: `new-thread:${this.state.draftEditorGeneration + 1}`,
            loadingThreadId: undefined,
            draftEditorGeneration: this.state.draftEditorGeneration + 1,
            messages,
            referenceCounter: 1,
            isStreaming: false,
            queuedFollowUpMessages: [],
            editingQueuedFollowUpId: null,
            showAllQueuedFollowUps: false,
            streamingMarkdown: null,
            streamingReasoning: null,
            reasoningByMessageId: {},
            steeredMessagesByMessageId: {},
            activeMessageId: null,
            inputContent: EMPTY_DOC,
            showThreadHistory: false,
            editModes: initializeEditModes(messages),
            isSearchOpen: initializeSearchStates(messages),
            isTagPickerOpen: initializeTagPickerStates(messages),
            isCopyMenuOpen: initializeCopyMenuStates(messages),
            responseNotesByMessageId: {},
            existingReferenceIds: [],
            missingReferenceIds: [],
            referenceMap: {},
            targetMessageId: undefined,
            ...getAgentChatState(createInitialAgentChatState()),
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
        })
        await this.loadModelsForCurrentRuntime({ cachedOnly: true })
    }

    private isBlankFreshDraftThread(
        src: AIChatViewSourceSnapshot = this.liveViewSource(),
    ): boolean {
        if (src.state.threadId != null) {
            return false
        }

        if (src.state.messages.some((message) => message.llmMessage != null)) {
            return false
        }

        if (src.state.messages.length !== 1) {
            return false
        }

        return !this.hasNonEmptyDraftInput(src)
    }

    private hasNonEmptyDraftInput(
        src: AIChatViewSourceSnapshot = this.liveViewSource(),
    ): boolean {
        const draftMessage = this.getDraftInputMessage(src)
        if (!draftMessage) {
            return false
        }

        return hasMeaningfulEditorContent(draftMessage.content)
    }

    private getDraftInputMessage(
        src: AIChatViewSourceSnapshot = this.liveViewSource(),
    ): ChatMessageEntity | null {
        for (let index = src.state.messages.length - 1; index >= 0; index--) {
            const message = src.state.messages[index]
            if (!message.llmMessage) {
                return message
            }
        }

        return null
    }

    private async applyLoadedThreadEntities(params: {
        entities: ContentEntity[]
        targetMessageId?: number
        loadingThreadId?: string
        readOnly: boolean
    }): Promise<void> {
        const thread = params.entities.find(
            (entity): entity is ChatThreadEntity =>
                entity.type === 'chatThread',
        )

        if (!thread) {
            throw new Error(
                'Shared chat thread payload did not include a thread',
            )
        }

        this.cacheContentEntities(params.entities)

        const references =
            params.entities.filter((e) => e.id !== thread.id) ?? []
        const messagesArray = createChatThreadViewMessages(thread.messages)
        const isHistoryOnlyThread = !thread.agent_state.provider_runtime
        const loadedAgentChat = createAgentChatStateFromThread(thread)
        const agentChat: AgentChatState = isHistoryOnlyThread
            ? {
                  ...loadedAgentChat,
                  connectionStatus: 'idle',
                  pendingApprovals: [],
              }
            : loadedAgentChat
        this.assertLoadedMessageContent(messagesArray)
        const messages = isHistoryOnlyThread
            ? messagesArray.filter((message) => message.llmMessage != null)
            : params.readOnly
              ? messagesArray
              : ensureTrailingDraftMessage(messagesArray)
        const { allReferences, existingReferenceIds } =
            resolveLoadedThreadReferences({
                references,
            })
        this.cacheContentEntities([thread, ...allReferences])
        const referenceMap = deriveReferenceMap({
            references: allReferences,
            messages,
        })
        const initialRefCount = getInitialReferenceCounter(referenceMap)
        this.setState({
            referenceCounter: initialRefCount,
            existingReferenceIds,
            missingReferenceIds: [],
            referenceMap,
        })
        const hydratedMessages = this.hydrateLoadedAssistantMessages(
            messages,
            allReferences.map((reference) => reference.id),
        )
        this.syncAgentActivityClock(agentChat)

        this.setState({
            threadId: thread.id,
            providerConversationRevision:
                thread.agent_state.provider_runtime?.conversation_revision,
            messages: [...hydratedMessages],
            referenceCounter: initialRefCount,
            showThreadHistory: false,
            sendMessageError: null,
            threadLoadState: 'success',
            threadLoadError: null,
            referencePersistenceState: 'pristine',
            referencePersistenceLastError: null,
            referencePersistenceStats: null,
            loadingThreadId: params.loadingThreadId,
            editModes: initializeEditModes(hydratedMessages),
            isSearchOpen: initializeSearchStates(hydratedMessages),
            isTagPickerOpen: initializeTagPickerStates(hydratedMessages),
            isCopyMenuOpen: initializeCopyMenuStates(hydratedMessages),
            responseNotesByMessageId: {},
            reasoningByMessageId: extractAssistantReasoningByMessageId(
                thread.messages,
                hydratedMessages,
            ),
            steeredMessagesByMessageId: extractSteeredMessagesByMessageId(
                thread.messages,
                hydratedMessages,
            ),
            existingReferenceIds,
            missingReferenceIds: [],
            referenceMap,
            targetMessageId: params.targetMessageId,
            ...getAgentChatState(agentChat),
            agentActivityNowMs: Date.now(),
            threadRuntime: thread.agent_state.provider_runtime
                ? 'provider'
                : undefined,
            isHistoryOnlyThread,
            selectedModelSource: undefined,
            openRouterRuntimeModelId: undefined,
            providerRuntimeConnectionId:
                thread.agent_state?.provider_runtime?.connection_id,
            providerRuntimeModelId: undefined,
        })
        if (!isHistoryOnlyThread) {
            // The cached load reads the connections from settings, so it
            // waits for settings to have them.
            await this.loadModelsForCurrentRuntime({
                cachedOnly: true,
                connectionsFromSettings: true,
            })
        }
    }

    getDraftTransferState(): {
        text: string
        hasStructuredReferences: boolean
    } {
        const draftMessage = this.getDraftInputMessage()
        const editorContent =
            draftMessage != null
                ? this.deps.globalLogic
                      .getEditor(
                          this.getEditorCacheId(draftMessage.id.toString()),
                      )
                      ?.getEditorJSONState()
                : null
        const content = editorContent ?? draftMessage?.content

        return {
            text: extractPlainTextFromEditorNode(content).trim(),
            hasStructuredReferences: editorNodeHasStructuredReferences(content),
        }
    }

    setMode(mode: 'fast' | 'deep') {
        this.setState({ mode })
    }

    get aiChatSettings() {
        return this.getAiChatSettingsFor(
            this.deps.globalLogic.plugins.settings.state.settings?.aiChat,
        )
    }

    private getAiChatSettingsFor(
        storedAiChatSettings: AIChatStoredSettings | undefined,
    ) {
        const settings = storedAiChatSettings ?? SETTINGS_CONFIG.aiChat

        return {
            ...SETTINGS_CONFIG.aiChat,
            ...settings,
            config: {
                ...SETTINGS_CONFIG.aiChat.config,
                ...settings.config,
                default_models: {
                    ...SETTINGS_CONFIG.aiChat.config.default_models,
                    ...settings.config.default_models,
                },
                default_thinking_levels: {
                    ...SETTINGS_CONFIG.aiChat.config.default_thinking_levels,
                    ...settings.config.default_thinking_levels,
                },
                providerRuntime: {
                    ...SETTINGS_CONFIG.aiChat.config.providerRuntime,
                    ...settings.config.providerRuntime,
                    connections: {
                        ...SETTINGS_CONFIG.aiChat.config.providerRuntime
                            .connections,
                        ...settings.config.providerRuntime?.connections,
                    },
                },
            },
        }
    }

    private get selectedModelSource(): AIChatModelSource | null {
        return this.getSelectedModelSourceFor(this.liveViewSource())
    }

    private getSelectedModelSourceFor(
        src: AIChatViewSourceSnapshot,
    ): AIChatModelSource | null {
        return this.resolveConfiguredModelSource(undefined, src)
    }

    private getConfiguredProviderRuntimeModelId(
        connectionId: string,
        src: AIChatViewSourceSnapshot = this.liveViewSource(),
    ): string | null {
        const selected = parseModelSelectionValue(
            src.aiChatSettings.config.selectedModelId ?? '',
        )
        const provider =
            src.state.providerRuntimeConnections.find(
                (connection) => connection.id === connectionId,
            )?.provider ??
            src.aiChatSettings.config.providerRuntime.connections[connectionId]
                ?.provider
        if (
            selected?.source.type === 'provider_runtime' &&
            (selected.source.provider === provider ||
                selected.source.connectionId === connectionId)
        ) {
            return selected.modelId
        }
        return (
            src.aiChatSettings.config.providerRuntime.connections[connectionId]
                ?.selectedModelId ?? null
        )
    }

    private get selectedOpenRouterModelId(): string | null {
        return this.getSelectedOpenRouterModelIdFor(this.liveViewSource())
    }

    private getSelectedOpenRouterModelIdFor(
        src: AIChatViewSourceSnapshot,
    ): string | null {
        if (!AIChatLogic.canChangeSelectedModel) {
            return null
        }

        return src.state.openRouterRuntimeModelId !== undefined
            ? src.state.openRouterRuntimeModelId
            : src.aiChatSettings.config.selectedModelId
    }

    get selectedModelId(): string | null {
        return this.getSelectedModelIdFor(this.liveViewSource())
    }

    getSelectedModelIdFor(src: AIChatViewSourceSnapshot): string | null {
        if (!AIChatLogic.canChangeSelectedModel) {
            return null
        }

        if (!AIChatLogic.usesProviderNativeModelSelector) {
            return src.aiChatSettings.config.selectedModelId
        }
        const source = this.getSelectedModelSourceFor(src)
        if (source?.type === 'openrouter') {
            return this.getSelectedOpenRouterModelIdFor(src)
        }
        if (source?.type === 'provider_runtime') {
            return src.state.providerRuntimeConnectionId === source.connectionId
                ? (src.state.providerRuntimeModelId ??
                      this.getConfiguredProviderRuntimeModelId(
                          source.connectionId,
                          src,
                      ))
                : this.getConfiguredProviderRuntimeModelId(
                      source.connectionId,
                      src,
                  )
        }
        return null
    }

    get defaultChatModel(): PromptTemplateModel | null {
        return this.getDefaultChatModelFor(this.liveViewSource())
    }

    getDefaultChatModelFor(
        src: AIChatViewSourceSnapshot,
    ): PromptTemplateModel | null {
        return src.aiChatSettings.config.default_models.chat
    }

    get defaultChatThinkingLevel(): AIThinkingLevel {
        return this.getDefaultChatThinkingLevelFor(this.liveViewSource())
    }

    getDefaultChatThinkingLevelFor(
        src: AIChatViewSourceSnapshot,
    ): AIThinkingLevel {
        return src.aiChatSettings.config.default_thinking_levels.chat
    }

    get selectedThinkingLevel(): AIThinkingLevel {
        return this.getSelectedThinkingLevelFor(this.liveViewSource())
    }

    getSelectedThinkingLevelFor(
        src: AIChatViewSourceSnapshot,
    ): AIThinkingLevel {
        return (
            src.aiChatSettings.config.selectedThinkingLevel ??
            this.getDefaultChatThinkingLevelFor(src)
        )
    }

    readonly canUseCustomAiModels: boolean = true

    get selectedChatModelId(): string {
        return this.getSelectedChatModelIdFor(this.liveViewSource())
    }

    getSelectedChatModelIdFor(src: AIChatViewSourceSnapshot): string {
        if (AIChatLogic.usesProviderNativeModelSelector) {
            const source = this.getSelectedModelSourceFor(src)
            if (source?.type === 'openrouter') {
                return (
                    this.getSelectedOpenRouterModelIdFor(src) ??
                    this.getDefaultChatModelFor(src)?.id ??
                    AGENT_CHAT_DEFAULT_MODEL_ID
                )
            }
            if (source?.type === 'provider_runtime') {
                const providerModelId =
                    src.state.providerRuntimeConnectionId ===
                    source.connectionId
                        ? (src.state.providerRuntimeModelId ??
                          this.getConfiguredProviderRuntimeModelId(
                              source.connectionId,
                              src,
                          ))
                        : this.getConfiguredProviderRuntimeModelId(
                              source.connectionId,
                              src,
                          )
                if (providerModelId) return providerModelId
            }
            if (!source) {
                throw new Error(this.getUnavailableChatModelMessageFor(src))
            }
            throw new Error(
                'No model is selected for this AI provider. Choose a model in the model picker and send again.',
            )
        }
        return (
            this.getSelectedModelIdFor(src) ??
            this.getDefaultChatModelFor(src)?.id ??
            AGENT_CHAT_DEFAULT_MODEL_ID
        )
    }

    /**
     * No provider model is chosen yet and none failed to load: the model
     * picker shows "Loading model..." and Send waits.
     */
    isChatModelLoadingFor(src: AIChatViewSourceSnapshot): boolean {
        if (!AIChatLogic.usesProviderNativeModelSelector) return false
        const source = this.getSelectedModelSourceFor(src)
        if (source == null) {
            // A new chat with no model chosen uses the default chat model,
            // which is known only once the default selection and the provider
            // connections have loaded. A send right after the chat opens (an
            // instant summary) waits for them instead of failing.
            return (
                src.state.threadRuntime == null &&
                !this.getHasExplicitChatModelSelectionFor(src) &&
                src.state.providerRuntimeModelsLoadError == null &&
                (src.state.defaultChatSelection === undefined ||
                    src.state.providerRuntimeConnectionState === 'unknown')
            )
        }
        if (source.type !== 'provider_runtime') return false
        const modelsLoadError = this.getHasValidOpenRouterApiKeyFor(src)
            ? src.state.availableModelsLoadError
            : src.state.providerRuntimeModelsLoadError
        return (
            this.getSelectedModelPickerValueFor(src) === '' &&
            modelsLoadError == null
        )
    }

    get selectedModelPickerValue(): string {
        return this.getSelectedModelPickerValueFor(this.liveViewSource())
    }

    getSelectedModelPickerValueFor(src: AIChatViewSourceSnapshot): string {
        if (AIChatLogic.usesProviderNativeModelSelector) {
            const source = this.getSelectedModelSourceFor(src)
            if (source?.type === 'openrouter') {
                const selectedOpenRouterModelId =
                    this.getSelectedOpenRouterModelIdFor(src)
                return selectedOpenRouterModelId
                    ? createOpenRouterModelSelectionValue(
                          selectedOpenRouterModelId,
                      )
                    : ''
            }
            if (source?.type === 'provider_runtime') {
                const modelId =
                    src.state.providerRuntimeConnectionId ===
                    source.connectionId
                        ? (src.state.providerRuntimeModelId ??
                          this.getConfiguredProviderRuntimeModelId(
                              source.connectionId,
                              src,
                          ))
                        : this.getConfiguredProviderRuntimeModelId(
                              source.connectionId,
                              src,
                          )
                const provider =
                    src.state.providerRuntimeConnections.find(
                        (connection) => connection.id === source.connectionId,
                    )?.provider ??
                    src.aiChatSettings.config.providerRuntime.connections[
                        source.connectionId
                    ]?.provider
                return modelId && provider
                    ? createProviderRuntimeModelSelectionValue(
                          provider,
                          modelId,
                      )
                    : ''
            }
            return ''
        }
        return this.getSelectedModelIdFor(src) ?? AI_CHAT_AUTO_MODEL_ID
    }

    get openRouterSelectedModelIds(): string[] {
        return this.getOpenRouterSelectedModelIdsFor(this.liveViewSource())
    }

    getOpenRouterSelectedModelIdsFor(src: AIChatViewSourceSnapshot): string[] {
        return Array.from(
            new Set(
                getEffectiveAIChatSelectedModels(src.aiChatSettings.config)
                    .map((model) => model.id.trim())
                    .filter((modelId) => modelId.length > 0),
            ),
        )
    }

    private get openRouterSelectedModels(): AIChatSelectedModel[] {
        return this.getOpenRouterSelectedModelsFor(this.liveViewSource())
    }

    private getOpenRouterSelectedModelsFor(
        src: AIChatViewSourceSnapshot,
    ): AIChatSelectedModel[] {
        const availableModelsById = new Map(
            src.state.availableModels.map((model) => [model.id, model]),
        )
        return [
            { id: AI_CHAT_AUTO_MODEL_ID, name: AI_CHAT_AUTO_MODEL_LABEL },
            ...this.getOpenRouterSelectedModelIdsFor(src)
                .map((id) => availableModelsById.get(id))
                .filter(
                    (model): model is OpenRouterModelSummary => model != null,
                ),
        ]
    }

    get selectedModelSections():
        | Array<{
              id: string
              title: string
              models: AIChatSelectedModel[]
          }>
        | undefined {
        return this.getSelectedModelSectionsFor(this.liveViewSource())
    }

    getSelectedModelSectionsFor(
        src: AIChatViewSourceSnapshot,
    ): ReturnType<typeof buildProviderRuntimeModelSections> | undefined {
        if (!AIChatLogic.usesProviderNativeModelSelector) return undefined

        return buildProviderRuntimeModelSections({
            connections: src.state.providerRuntimeConnections,
            modelsByConnectionId: Object.fromEntries(
                src.state.providerRuntimeConnections.map((connection) => [
                    connection.id,
                    this.getProviderRuntimeConnectionModels(connection, src),
                ]),
            ),
            activeConnectionId: src.state.providerRuntimeConnectionId,
        })
    }

    get selectedModels(): AIChatSelectedModel[] {
        return this.getSelectedModelsFor(this.liveViewSource())
    }

    getSelectedModelsFor(src: AIChatViewSourceSnapshot): AIChatSelectedModel[] {
        return AIChatLogic.usesProviderNativeModelSelector
            ? (this.getSelectedModelSectionsFor(src) ?? []).flatMap(
                  (section) => section.models,
              )
            : this.getOpenRouterSelectedModelsFor(src)
    }

    get openRouterApiKey(): string {
        return this.aiChatSettings.config.openRouterApiKey
    }

    get openRouterApiKeyStatus() {
        return this.getOpenRouterApiKeyStatusFor(this.liveViewSource())
    }

    getOpenRouterApiKeyStatusFor(src: AIChatViewSourceSnapshot) {
        return (
            src.state.openRouterKeyOptimisticStatus ??
            src.aiChatSettings.config.openRouterApiKeyStatus
        )
    }

    get hasValidOpenRouterApiKey(): boolean {
        return this.getHasValidOpenRouterApiKeyFor(this.liveViewSource())
    }

    getHasValidOpenRouterApiKeyFor(src: AIChatViewSourceSnapshot): boolean {
        if (src.state.openRouterKeyOptimisticStatus != null) {
            return src.state.openRouterKeyOptimisticStatus.valid === true
        }
        return src.aiChatSettings.config.aiProviderConnections.some(
            (connection) =>
                connection.provider === 'openrouter' &&
                connection.status === 'connected',
        )
    }

    get hasActiveAiChatSubscription(): boolean {
        return this.getHasActiveAiChatSubscriptionFor(this.liveViewSource())
    }

    getHasActiveAiChatSubscriptionFor(src: AIChatViewSourceSnapshot): boolean {
        return hasActiveAiChatSubscription(src.userEntitlements)
    }

    get insufficientCreditsDisplayMessage(): string {
        return this.getInsufficientCreditsDisplayMessageFor(
            this.liveViewSource(),
        )
    }

    getInsufficientCreditsDisplayMessageFor(
        src: AIChatViewSourceSnapshot,
    ): string {
        return this.getHasActiveAiChatSubscriptionFor(src)
            ? SUBSCRIBER_PREMIUM_MODEL_PROVIDER_MESSAGE
            : INSUFFICIENT_CREDITS_DISPLAY_MESSAGE
    }

    get shouldDisplayInsufficientCreditsMessage(): boolean {
        return this.getShouldDisplayInsufficientCreditsMessageFor(
            this.liveViewSource(),
        )
    }

    getShouldDisplayInsufficientCreditsMessageFor(
        src: AIChatViewSourceSnapshot,
    ): boolean {
        const hasConnectedProvider =
            this.getHasValidOpenRouterApiKeyFor(src) ||
            src.state.providerRuntimeConnections.length > 0 ||
            src.aiChatSettings.config.aiProviderConnections.some(
                (connection) => connection.status === 'connected',
            )

        if (hasConnectedProvider) {
            return false
        }
        if (!this.getHasActiveAiChatSubscriptionFor(src)) {
            return true
        }
        return this.getSelectedModelSelectionFor(src).kind === 'custom'
    }

    get shouldOfferUpgradeForInsufficientCredits(): boolean {
        return this.getShouldOfferUpgradeForInsufficientCreditsFor(
            this.liveViewSource(),
        )
    }

    getShouldOfferUpgradeForInsufficientCreditsFor(
        src: AIChatViewSourceSnapshot,
    ): boolean {
        return !this.getHasActiveAiChatSubscriptionFor(src)
    }

    get maskedOpenRouterApiKey(): string | null {
        return this.openRouterApiKeyStatus?.maskedKey ?? null
    }

    get selectedModelSelection(): AIModelSelection {
        return this.getSelectedModelSelectionFor(this.liveViewSource())
    }

    getSelectedModelSelectionFor(
        src: AIChatViewSourceSnapshot,
    ): AIModelSelection {
        if (
            this.getSelectedModelIdFor(src) == null ||
            this.getSelectedModelIdFor(src) === AI_CHAT_AUTO_MODEL_ID
        ) {
            return { kind: 'auto' }
        }
        return {
            kind: 'custom',
            modelId: this.getSelectedChatModelIdFor(src),
            fundingSource: 'byok',
        }
    }

    private getChatTargetModelId(): string {
        return this.selectedChatModelId
    }

    private mergeAvailableModels(models: OpenRouterModelSummary[]): void {
        if (models.length === 0) {
            return
        }

        const nextModels = new Map(
            this.state.availableModels.map((model) => [model.id, model]),
        )
        for (const model of models) {
            nextModels.set(model.id, model)
        }

        this.setState({
            availableModels: Array.from(nextModels.values()).sort((a, b) =>
                a.name.localeCompare(b.name),
            ),
        })
    }

    private async ensureTargetModelSummary(
        modelId: string,
    ): Promise<OpenRouterModelSummary> {
        const availableModel = this.state.availableModels.find(
            (model) =>
                model.id === modelId &&
                typeof model.contextWindowTokens === 'number' &&
                model.contextWindowTokens > 0,
        )
        if (availableModel) {
            return availableModel
        }

        const storedSelectedModel = this.selectedModels.find(
            (model) =>
                model.id === modelId &&
                typeof model.contextWindowTokens === 'number' &&
                model.contextWindowTokens > 0,
        )
        if (storedSelectedModel) {
            return {
                ...storedSelectedModel,
                name: storedSelectedModel.name ?? storedSelectedModel.id,
                inputPricePerMillion:
                    storedSelectedModel.inputPricePerMillion ?? 0,
                outputPricePerMillion:
                    storedSelectedModel.outputPricePerMillion ?? 0,
            }
        }

        const fetchedModels = await this.fetchAgentOpenRouterModels(
            this.openRouterApiKey,
            [modelId],
        )
        this.mergeAvailableModels(fetchedModels)

        const fetchedModel = fetchedModels.find(
            (model) =>
                model.id === modelId &&
                typeof model.contextWindowTokens === 'number' &&
                model.contextWindowTokens > 0,
        )
        if (fetchedModel) {
            return fetchedModel
        }

        throw new Error(
            `Failed to determine the context window for model "${modelId}". Memex refuses to truncate or summarize full YouTube transcripts when checking prompt size.`,
        )
    }

    private async assertMessagesFitTargetModelContext(
        messages: OpenRouterMessage[],
    ): Promise<void> {
        const targetModelId = this.getChatTargetModelId()
        const targetModel = await this.ensureTargetModelSummary(targetModelId)
        const contextWindowTokens = targetModel.contextWindowTokens

        if (
            typeof contextWindowTokens !== 'number' ||
            !Number.isFinite(contextWindowTokens) ||
            contextWindowTokens <= 0
        ) {
            throw new Error(
                `Failed to determine the context window for model "${targetModelId}". Memex refuses to truncate or summarize full YouTube transcripts when checking prompt size.`,
            )
        }

        const estimatedPromptTokens = estimateOpenRouterMessageTokens(messages)
        const promptTokenBudget = getPromptTokenBudget(contextWindowTokens)

        if (estimatedPromptTokens <= promptTokenBudget) {
            return
        }

        throw new Error(
            `Full YouTube transcript exceeds the selected model's context window. Memex refused to truncate or summarize it, and model "${targetModel.name}" cannot accept the full transcript.`,
        )
    }

    get filteredAvailableModels(): OpenRouterModelSummary[] {
        return this.getFilteredAvailableModelsFor(this.liveViewSource())
    }

    getFilteredAvailableModelsFor(
        src: AIChatViewSourceSnapshot,
    ): OpenRouterModelSummary[] {
        return filterOpenRouterModelsBySearchQuery(
            src.state.availableModels,
            src.state.modelSearchQuery,
        )
    }

    requestUpgradeForInsufficientCredits = async (): Promise<void> => {
        await this.deps.globalLogic.requestUpgradeFlow({
            source: 'action-gate',
        })
    }

    requestProviderForInsufficientCredits = (): void => {
        this.setModelAccessSetupOpen(true)
    }

    private resolveProviderForReauthentication():
        | AiRuntimeProvider
        | undefined {
        if (this.lastAuthFailureProvider) {
            return this.lastAuthFailureProvider
        }
        const reauthConnection =
            this.aiChatSettings.config.aiProviderConnections.find(
                (connection) =>
                    !isOpenRouterKeyStatusConnection(connection) &&
                    connection.status === 'reauthentication_required',
            )
        if (reauthConnection) {
            return reauthConnection.provider
        }
        const activeConnectionId = this.state.providerRuntimeConnectionId
        if (activeConnectionId) {
            const activeProvider =
                this.state.providerRuntimeConnections.find(
                    (connection) => connection.id === activeConnectionId,
                )?.provider ??
                this.aiChatSettings.config.providerRuntime.connections[
                    activeConnectionId
                ]?.provider
            if (activeProvider) {
                return activeProvider
            }
        }
        const selectedModel = parseModelSelectionValue(
            this.aiChatSettings.config.selectedModelId ?? '',
        )
        if (selectedModel?.source.type === 'provider_runtime') {
            return selectedModel.source.provider
        }
        return undefined
    }

    private async refreshProviderConnectionsAfterAuthFailure(): Promise<void> {
        const signal = this.signal
        try {
            await this.deps.bgModules.settings.refreshSettings({
                afterPending: true,
            })
            if (signal.aborted) return
            await this.loadModelsForCurrentRuntime()
        } catch (error) {
            if (signal.aborted) return
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context:
                        'agent-chat-refresh-provider-connections-after-auth-failure',
                    errorClass: 'yellow',
                },
            })
            emitErrorToContentScript({
                logger: this.deps.services.logger,
                events: this.currentInputs.events,
                message: 'Could not refresh AI provider connection status.',
            })
        }
    }

    private async handleProviderReconnected(): Promise<void> {
        const signal = this.signal
        try {
            await this.deps.bgModules.settings.refreshSettings({
                afterPending: true,
            })
            if (signal.aborted) return
            await this.refreshProviderRuntimeConnection()
        } catch (error) {
            if (signal.aborted) return
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'agent-chat-refresh-provider-after-reconnect',
                    errorClass: 'yellow',
                },
            })
            emitErrorToContentScript({
                logger: this.deps.services.logger,
                events: this.currentInputs.events,
                message: 'Could not refresh AI provider after reconnecting.',
            })
        }
    }

    requestProviderReconnect = (): void => {
        const provider = this.resolveProviderForReauthentication()
        this.deps.globalLogic.showFullScreenOverlay(
            'ai-provider-connection-required',
            {
                provider,
                mode: provider ? 'connection-failed' : 'connection-required',
                onConnected: () => {
                    this.lastAuthFailureProvider = null
                    void this.handleProviderReconnected()
                },
            },
            'document-body',
            false,
            true,
            true,
        )
    }

    requestUpgradeForModelSelection = async (): Promise<void> => {
        await this.deps.globalLogic.requestUpgradeFlow({
            source: 'ai-model-selection',
        })
    }

    private async updateAIChatConfig(
        config: Partial<{
            openRouterApiKey: string
            selectedModels: AIChatSelectedModel[]
            selectedModelsMode: AIChatSelectedModelsMode
            selectedModelDetails: OpenRouterModelSummary[]
            selectedModelId: string | null
            selectedModelSource: AIChatModelSource | null
            selectedThinkingLevel: AIThinkingLevel | null
            selectedSpeed: AIChatModelSpeed | null
            includeWebResults: boolean
            favoriteModelIds: string[]
            providerRuntime: typeof SETTINGS_CONFIG.aiChat.config.providerRuntime
            default_models: typeof SETTINGS_CONFIG.aiChat.config.default_models
            default_thinking_levels: typeof SETTINGS_CONFIG.aiChat.config.default_thinking_levels
        }>,
    ): Promise<void> {
        const nextConfig = {
            ...this.aiChatSettings.config,
            ...config,
        }

        await this.deps.globalLogic.plugins.settings.updateSettingConfig(
            SETTINGS_CONFIG.aiChat.id,
            nextConfig,
        )
    }

    setModelPickerOpen = async (isOpen: boolean) => {
        this.setState({
            isModelPickerOpen: isOpen,
            openRouterKeyDraft: '',
            modelSearchQuery: isOpen ? this.state.modelSearchQuery : '',
            showOnlyFreeModels: isOpen ? this.state.showOnlyFreeModels : false,
            availableModelsLoadError: isOpen
                ? this.state.availableModelsLoadError
                : null,
        })

        if (isOpen && this.state.availableModelsLoadState !== 'running') {
            if (this.hasValidOpenRouterApiKey) {
                await this.loadAvailableModels()
            } else {
                await this.loadModelsForCurrentRuntime()
            }
        }
    }

    setModelSearchQuery = (modelSearchQuery: string) => {
        this.setState({ modelSearchQuery })
    }

    setShowOnlyFreeModels = (showOnlyFreeModels: boolean) => {
        this.setState({ showOnlyFreeModels })
    }

    setOpenRouterKeyDraft = (openRouterKeyDraft: string) => {
        this.setState({
            openRouterKeyDraft,
            openRouterKeyMutationResult: null,
            openRouterKeyOptimisticStatus: null,
        })
    }

    saveOpenRouterKeyAndLoadModels = async () => {
        if (!this.canUseCustomAiModels) {
            await this.requestUpgradeForModelSelection()
            return
        }

        const nextKey = this.state.openRouterKeyDraft.trim()
        if (!nextKey.length) {
            this.setState({
                availableModelsLoadError:
                    'Enter an OpenRouter API key to save a personal key.',
            })
            return
        }

        await this.executeTask('openRouterKeySave', async () => {
            try {
                this.setState({
                    openRouterKeyMutationResult: null,
                    openRouterKeyOptimisticStatus: null,
                    availableModelsLoadError: null,
                })

                const settings =
                    await this.deps.bgModules.settings.saveOpenRouterApiKey(
                        nextKey,
                    )

                this.setState({
                    openRouterKeyDraft: '',
                    openRouterKeyMutationResult: 'saved',
                    openRouterKeyOptimisticStatus:
                        settings.aiChat.config.openRouterApiKeyStatus,
                    availableModelsLoadError: null,
                })
            } catch (error) {
                const message =
                    error instanceof Error ? error.message : String(error)

                this.setState({
                    openRouterKeyDraft: '',
                    openRouterKeyMutationResult: null,
                    openRouterKeyOptimisticStatus: null,
                    availableModelsLoadState: 'error',
                    availableModelsLoadError: message,
                })
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'agent-chat-openrouter-key-save-failed',
                        errorClass: 'yellow',
                    },
                })
                throw error
            }
        })
        if (
            !this.signal.aborted &&
            this.state.openRouterKeySaveState === 'success'
        ) {
            await this.loadAvailableModels()
        }
    }

    removeOpenRouterKey = async () => {
        await this.executeTask('openRouterKeySave', async () => {
            try {
                this.setState({
                    openRouterKeyMutationResult: null,
                    openRouterKeyOptimisticStatus: null,
                    availableModelsLoadError: null,
                })
                await this.deps.bgModules.settings.removeOpenRouterApiKey()
                this.setState({
                    openRouterKeyDraft: '',
                    openRouterKeyMutationResult: 'removed',
                    openRouterKeyOptimisticStatus: null,
                    availableModelsLoadError: null,
                })
            } catch (error) {
                const message =
                    error instanceof Error ? error.message : String(error)

                this.setState({
                    openRouterKeyMutationResult: null,
                    openRouterKeyOptimisticStatus: null,
                    availableModelsLoadError: message,
                })
                throw error
            }
        })
    }

    async loadAvailableModels(): Promise<void> {
        const signal = this.availableModelsRequest.start()
        this.setState({
            availableModelsLoadState: 'running',
            availableModelsLoadError: null,
        })
        try {
            // The shortlist editor and chat picker use this catalog of
            // tool-capable OpenRouter models.
            const availableModels =
                await this.deps.bgModules.settings.fetchOpenRouterModels(
                    undefined,
                    { requireTools: true },
                )
            if (signal.aborted) return

            this.setState({
                availableModels,
                availableModelsLoadState: 'success',
            })
        } catch (error) {
            if (signal.aborted) return
            this.setState({
                availableModelsLoadState: 'error',
                availableModelsLoadError:
                    error instanceof Error ? error.message : String(error),
            })
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'agent-chat-load-openrouter-catalog',
                    errorClass: 'yellow',
                },
            })
        }
    }

    loadSelectedModelMetadata = async (
        additionalModelIds: string[] = [],
    ): Promise<void> => {
        if (AIChatLogic.usesProviderNativeModelSelector) {
            // The picker's OpenRouter entry lists the whole daily catalog.
            if (
                this.state.availableModelsLoadState === 'pristine' ||
                this.state.availableModelsLoadState === 'error'
            ) {
                void this.loadAvailableModels()
            }
            await this.loadProviderRuntimeModels()
            return
        }
        await this.loadOpenRouterSelectedModelMetadata(additionalModelIds)
    }

    /**
     * The picker's Refresh: rediscovers the model lists of the active rail
     * entry's provider accounts (all of them for favourites). OpenRouter
     * reloads the daily catalog. The current lists stay shown meanwhile.
     */
    refreshSelectedModelMetadata = async (
        railId: string = AI_CHAT_MODEL_PICKER_FAVORITES_ID,
    ): Promise<void> => {
        if (!AIChatLogic.usesProviderNativeModelSelector) {
            await this.loadAvailableModels()
            return
        }
        const refreshesAll = railId === AI_CHAT_MODEL_PICKER_FAVORITES_ID
        if (refreshesAll || railId === 'openrouter') {
            void this.loadAvailableModels()
            if (!refreshesAll) return
        }
        if (this.state.providerRuntimeModelsLoadState === 'running') return
        await this.loadProviderRuntimeModels(undefined, {
            refresh: refreshesAll ? true : (railId as AiRuntimeProvider),
        }).catch((error: unknown) => {
            // The picker shows the failure; this only reports it.
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'agent-chat-refresh-provider-models',
                    errorClass: 'yellow',
                },
            })
        })
    }

    getFavoriteModelIdsFor(src: AIChatViewSourceSnapshot): string[] {
        return (
            src.state.favoriteModelIdsOverride ??
            src.aiChatSettings.config.favoriteModelIds
        )
    }

    /** The saved speed choice; the request sends it only for fast models. */
    getSelectedSpeedFor(src: AIChatViewSourceSnapshot): AIChatModelSpeed {
        return (
            src.state.selectedSpeedOverride ??
            src.aiChatSettings.config.selectedSpeed ??
            'standard'
        )
    }

    private get selectedSpeed(): AIChatModelSpeed {
        const src = this.liveViewSource()
        const selectedValue = this.getSelectedModelPickerValueFor(src)
        const supportsFastMode =
            this.getSelectedModelsFor(src).find(
                (model) => model.id === selectedValue,
            )?.supportsFastMode === true
        return supportsFastMode ? this.getSelectedSpeedFor(src) : 'standard'
    }

    /** Optimistic: shows the speed at once and restores it on failure. */
    setSelectedSpeed = async (selectedSpeed: AIChatModelSpeed) => {
        await this.updateModelPreference(
            { selectedSpeed },
            'agent-chat-model-speed-update-failed',
            'Could not save the speed',
        )
    }

    /** The provider's own web search in replies; on by default. */
    getIncludeWebResultsFor(src: AIChatViewSourceSnapshot): boolean {
        return (
            src.state.includeWebResultsOverride ??
            src.aiChatSettings.config.includeWebResults
        )
    }

    /** Optimistic: flips the web results choice and restores it on failure. */
    toggleIncludeWebResults = async () => {
        await this.updateModelPreference(
            {
                includeWebResults: !this.getIncludeWebResultsFor(
                    this.liveViewSource(),
                ),
            },
            'agent-chat-include-web-results-update-failed',
            'Could not save the web results setting',
        )
    }

    /** Optimistic: stars or unstars a model and restores it on failure. */
    toggleFavoriteModel = async (modelValue: string) => {
        const favoriteModelIds = this.getFavoriteModelIdsFor(
            this.liveViewSource(),
        )
        await this.updateModelPreference(
            {
                favoriteModelIds: favoriteModelIds.includes(modelValue)
                    ? favoriteModelIds.filter((id) => id !== modelValue)
                    : [...favoriteModelIds, modelValue],
            },
            'agent-chat-favorite-model-update-failed',
            'Could not save your favourite models',
        )
    }

    /** Alt+1 to Alt+9: selects the favourite at that position. */
    selectFavoriteModel = (index: number): boolean => {
        const modelValue = this.getFavoriteModelIdsFor(this.liveViewSource())[
            index
        ]
        if (!modelValue || !AIChatLogic.canChangeSelectedModel) return false
        void this.selectModel(modelValue)
        return true
    }

    /** The picker's and the hotkeys' model choice; a failure shows there. */
    selectModel = async (modelValue: string): Promise<void> => {
        this.setState({ modelPreferenceError: null })
        try {
            await this.setSelectedModelId(modelValue)
        } catch (error) {
            this.handleModelSelectionError(error)
        }
    }

    private handleModelSelectionError(error: unknown): void {
        this.setState({
            modelPreferenceError:
                error instanceof Error ? error.message : String(error),
        })
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'agent-chat-model-selection-failed',
                errorClass: 'yellow',
            },
        })
    }

    private async updateModelPreference(
        update: {
            favoriteModelIds?: string[]
            selectedSpeed?: AIChatModelSpeed
            includeWebResults?: boolean
        },
        context: string,
        message: string,
    ): Promise<void> {
        const updateId = ++this.modelPreferenceUpdateId
        const overrides = {
            favoriteModelIds: this.state.favoriteModelIdsOverride,
            selectedSpeed: this.state.selectedSpeedOverride,
            includeWebResults: this.state.includeWebResultsOverride,
            ...update,
        }
        this.setState({
            favoriteModelIdsOverride: overrides.favoriteModelIds,
            selectedSpeedOverride: overrides.selectedSpeed,
            includeWebResultsOverride: overrides.includeWebResults,
            modelPreferenceError: null,
        })
        try {
            await this.updateAIChatConfig(update)
        } catch (error) {
            this.setState({ modelPreferenceError: message })
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: { context, errorClass: 'yellow' },
            })
        } finally {
            // Settings now hold the saved value, or the old one on failure.
            if (this.modelPreferenceUpdateId === updateId) {
                this.setState({
                    favoriteModelIdsOverride: undefined,
                    selectedSpeedOverride: undefined,
                    includeWebResultsOverride: undefined,
                })
            }
        }
    }

    /**
     * The model picker's rail: each provider with a connected account or one
     * that needs reconnecting, then OpenRouter. A rail entry warns when one of
     * its accounts is disconnected.
     */
    getModelPickerProvidersFor(
        src: AIChatViewSourceSnapshot,
    ): AIChatModelPickerProvider[] {
        const accounts = src.aiChatSettings.config.aiProviderConnections
        const providers = new Set<AiRuntimeProvider>([
            ...src.state.providerRuntimeConnections.map(
                (connection) => connection.provider,
            ),
            ...accounts.map((connection) => connection.provider),
            'openrouter',
        ])
        return AI_RUNTIME_PROVIDERS.filter((provider) =>
            providers.has(provider),
        ).map((provider) => {
            const disconnected = accounts.find(
                (connection) =>
                    connection.provider === provider &&
                    DISCONNECTED_CONNECTION_STATUSES.has(connection.status),
            )
            return {
                id: provider,
                label: PROVIDER_RUNTIME_LABELS[provider],
                modelProvider: PROVIDER_RUNTIME_MODEL_PROVIDERS[provider],
                warning: disconnected
                    ? `Your ${PROVIDER_RUNTIME_LABELS[provider]} ${
                          disconnected.authMode === 'subscription'
                              ? 'subscription'
                              : 'API key'
                      } ${DISCONNECTED_CONNECTION_STATUS_TEXT[disconnected.status]}. Reconnect it to use its models.`
                    : null,
            }
        })
    }

    getModelPickerModelsFor(
        src: AIChatViewSourceSnapshot,
    ): Record<string, AIChatSelectedModel[]> {
        const modelsByProvider: Record<string, AIChatSelectedModel[]> =
            Object.fromEntries(
                (this.getSelectedModelSectionsFor(src) ?? []).map((section) => [
                    section.provider,
                    section.models,
                ]),
            )
        // OpenRouter is listed without a key too; picking a model then asks
        // for one. Its rows always come from the catalog with prices, also
        // when a connected key gives OpenRouter a provider section, whose
        // rows carry none.
        modelsByProvider.openrouter = src.state.availableModels.flatMap(
            (model) =>
                model.supportsTools
                    ? [
                          {
                              ...mapProviderRuntimeModel(
                                  'openrouter',
                                  mapOpenRouterCatalogModel(model),
                              ),
                              inputPricePerMillion: model.inputPricePerMillion,
                              outputPricePerMillion:
                                  model.outputPricePerMillion,
                          },
                      ]
                    : [],
        )
        return modelsByProvider
    }

    /** Opens the reconnect flow for a provider the picker warned about. */
    requestProviderReconnectFor = (providerId: string): void => {
        const provider = AI_RUNTIME_PROVIDERS.find((id) => id === providerId)
        if (provider) this.lastAuthFailureProvider = provider
        this.requestProviderReconnect()
    }

    /**
     * Loads the catalog details of favourite and selected OpenRouter models,
     * and of the default model, which a connection without a chosen model
     * runs (the full catalog loads only when the picker opens).
     */
    private async loadOpenRouterFavoriteModelDetails(): Promise<void> {
        const signal = this.signal
        const config = this.aiChatSettings.config
        const loadedIds = new Set(
            this.state.availableModels.map((model) => model.id),
        )
        const modelIds = Array.from(
            new Set([
                AGENT_CHAT_DEFAULT_MODEL_ID,
                ...[...config.favoriteModelIds, config.selectedModelId ?? '']
                    .map((value) => parseModelSelectionValue(value))
                    .flatMap((selection) =>
                        selection?.source.type === 'provider_runtime' &&
                        selection.source.provider === 'openrouter'
                            ? [selection.modelId]
                            : [],
                    ),
                ...Object.values(config.providerRuntime.connections).flatMap(
                    (connection) =>
                        connection.provider === 'openrouter' &&
                        connection.selectedModelId
                            ? [connection.selectedModelId]
                            : [],
                ),
            ]),
        ).filter((modelId) => !loadedIds.has(modelId))
        if (modelIds.length === 0) return
        try {
            const models = await this.fetchAgentOpenRouterModels(
                undefined,
                modelIds,
            )
            if (signal.aborted) return
            this.mergeAvailableModels(models)
        } catch (error) {
            if (signal.aborted) return
            this.setState({
                availableModelsLoadError:
                    error instanceof Error ? error.message : String(error),
            })
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'agent-chat-load-openrouter-favorite-models',
                    errorClass: 'yellow',
                },
            })
        }
    }

    private async loadOpenRouterSelectedModelMetadata(
        additionalModelIds: string[] = [],
    ): Promise<void> {
        if (this.state.availableModelsLoadState === 'running') {
            return
        }

        const availableModelsById = new Map(
            this.state.availableModels.map((model) => [model.id, model]),
        )
        const missingModelIds = Array.from(
            new Set([
                ...this.openRouterSelectedModelIds,
                this.aiChatSettings.config.selectedModelId ??
                    this.defaultChatModel?.id ??
                    AGENT_CHAT_DEFAULT_MODEL_ID,
                ...additionalModelIds,
            ]),
        ).filter((modelId) => {
            const availableModel = availableModelsById.get(modelId)
            return (
                availableModel == null ||
                typeof availableModel.inputPricePerMillion !== 'number' ||
                availableModel.name.trim().length === 0
            )
        })

        if (missingModelIds.length === 0) {
            return
        }

        try {
            const models = await this.fetchAgentOpenRouterModels(
                this.openRouterApiKey,
                missingModelIds,
            )
            this.mergeAvailableModels(models)
        } catch (error) {
            this.setState({
                availableModelsLoadError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    private async applySelectedModelId(
        selectedModelId: string | null,
        selectedModelSource?: AIChatModelSource,
        modelConfig: AIChatModelConfigUpdates = {},
    ): Promise<void> {
        const selectedModel = selectedModelId
            ? this.resolvePromptTemplateModelForId(selectedModelId)
            : null

        await this.updateAIChatConfig({
            ...modelConfig,
            selectedModelId,
            ...(selectedModelSource ? { selectedModelSource } : {}),
            default_models: {
                ...this.aiChatSettings.config.default_models,
                chat: selectedModel,
            },
        })
    }

    private async applyOpenRouterModelSelection(
        selectedModelId: string | null,
        modelConfig: AIChatModelConfigUpdates = {},
    ): Promise<void> {
        if (!AIChatLogic.usesProviderNativeModelSelector) {
            await this.applySelectedModelId(
                selectedModelId,
                undefined,
                modelConfig,
            )
            return
        }

        const previousSource = this.state.selectedModelSource
        const previousOpenRouterModelId = this.state.openRouterRuntimeModelId
        const source: AIChatModelSource = { type: 'openrouter' }
        this.setState({
            selectedModelSource: source,
            openRouterRuntimeModelId: selectedModelId,
        })
        try {
            await this.applySelectedModelId(
                selectedModelId,
                source,
                modelConfig,
            )
        } catch (error) {
            this.setState({
                selectedModelSource: previousSource,
                openRouterRuntimeModelId: previousOpenRouterModelId,
            })
            throw error
        }
    }

    setSelectedModelId = async (
        selectedModelId: string | null,
        modelConfig: AIChatModelConfigUpdates = {},
    ) => {
        if (!AIChatLogic.canChangeSelectedModel) {
            await this.applyOpenRouterModelSelection(null, modelConfig)
            return
        }

        const parsedModelSelection = selectedModelId
            ? parseModelSelectionValue(selectedModelId)
            : null
        const isOpenRouterAutoSelection =
            selectedModelId == null ||
            selectedModelId === AI_CHAT_AUTO_MODEL_ID ||
            (parsedModelSelection?.source.type === 'openrouter' &&
                parsedModelSelection.modelId === AI_CHAT_AUTO_MODEL_ID)
        if (isOpenRouterAutoSelection) {
            await this.applyOpenRouterModelSelection(null, modelConfig)
            return
        }
        if (selectedModelId == null) return

        if (AIChatLogic.usesProviderNativeModelSelector) {
            const selection = selectedModelId
                ? parseModelSelectionValue(selectedModelId)
                : null
            if (!selection) {
                throw new Error(
                    'Select a model available to one of your connected accounts.',
                )
            }

            const previousSource = this.state.selectedModelSource
            const previousConnectionId = this.state.providerRuntimeConnectionId
            const previousModelId = this.state.providerRuntimeModelId

            if (selection.source.type === 'openrouter') {
                if (
                    !this.openRouterSelectedModels.some(
                        (model) => model.id === selection.modelId,
                    ) &&
                    !modelConfig.selectedModels?.some(
                        (model) => model.id === selection.modelId,
                    )
                ) {
                    throw new Error(
                        'Select a model available through OpenRouter.',
                    )
                }
                const openRouterModelId =
                    selection.modelId === AI_CHAT_AUTO_MODEL_ID
                        ? null
                        : selection.modelId
                if (
                    openRouterModelId != null &&
                    !this.hasValidOpenRouterApiKey
                ) {
                    this.openModelAccessSetup(selectedModelId)
                    return
                }
                await this.applyOpenRouterModelSelection(
                    openRouterModelId,
                    modelConfig,
                )
                return
            }

            const selectedSource = selection.source
            const connection = this.state.providerRuntimeConnections.find(
                (candidate) =>
                    (selectedSource.provider
                        ? candidate.provider === selectedSource.provider
                        : candidate.id === selectedSource.connectionId) &&
                    this.getProviderRuntimeConnectionModels(candidate).some(
                        (model) => model.id === selection.modelId,
                    ),
            )
            if (!connection) {
                this.openModelAccessSetup(selectedModelId)
                return
            }
            const connectionId = connection.id
            const availableModels =
                this.getProviderRuntimeConnectionModels(connection)
            const selectedProviderModel = availableModels.find(
                (model) => model.id === selection.modelId,
            )
            if (!selectedProviderModel) {
                throw new Error(
                    'The selected model is not available to that provider account.',
                )
            }
            const providerRuntime = this.aiChatSettings.config.providerRuntime
            const storedConnection = providerRuntime.connections[connectionId]
            const source: AIChatModelSource = {
                type: 'provider_runtime',
                connectionId,
            }
            this.setState({
                selectedModelSource: source,
                providerRuntimeConnectionId: connectionId,
                providerRuntimeModelId: selection.modelId,
                providerRuntimeModels: availableModels,
            })
            try {
                await this.updateAIChatConfig({
                    ...modelConfig,
                    selectedModelId,
                    selectedModelSource: source,
                    providerRuntime: {
                        connectionId,
                        connections: {
                            ...providerRuntime.connections,
                            [connectionId]: {
                                provider: selectedProviderModel.provider,
                                selectedModelId: selection.modelId,
                                availableModels: persistsProviderRuntimeModels(
                                    selectedProviderModel.provider,
                                )
                                    ? availableModels
                                    : [],
                                modelsUpdatedAt:
                                    storedConnection?.modelsUpdatedAt ??
                                    Date.now(),
                            },
                        },
                    },
                })
            } catch (error) {
                this.setState({
                    selectedModelSource: previousSource,
                    providerRuntimeConnectionId: previousConnectionId,
                    providerRuntimeModelId: previousModelId,
                })
                throw error
            }
            return
        }
        selectedModelId =
            selectedModelId === AI_CHAT_AUTO_MODEL_ID ? null : selectedModelId
        if (selectedModelId == null) {
            await this.applySelectedModelId(null, undefined, modelConfig)
            return
        }

        if (!this.hasValidOpenRouterApiKey) {
            this.openModelAccessSetup(selectedModelId)
            return
        }

        await this.applySelectedModelId(selectedModelId, undefined, modelConfig)
    }

    private openModelAccessSetup(selectedModelId: string): void {
        this.setState({
            isModelAccessSetupOpen: true,
            pendingModelAccessSelectionId: selectedModelId,
        })
    }

    setModelAccessSetupOpen = (isOpen: boolean): void => {
        this.setState({
            isModelAccessSetupOpen: isOpen,
            ...(!isOpen ? { pendingModelAccessSelectionId: null } : {}),
        })
    }

    connectModelAccess = async (
        openRouterKeyStatus?: OpenRouterApiKeyStatus | null,
    ): Promise<void> => {
        const pendingSelectionId = this.state.pendingModelAccessSelectionId
        await this.refreshProviderRuntimeConnection(openRouterKeyStatus)
        this.setModelAccessSetupOpen(false)
        if (pendingSelectionId) {
            await this.setSelectedModelId(pendingSelectionId)
        }
    }

    setSelectedThinkingLevel = async (
        selectedThinkingLevel: AIThinkingLevel,
    ) => {
        await this.updateAIChatConfig({
            selectedThinkingLevel,
            default_thinking_levels: {
                ...this.aiChatSettings.config.default_thinking_levels,
                chat: selectedThinkingLevel,
            },
        })
    }

    private resolvePromptTemplateModelForId(
        modelId: string,
    ): PromptTemplateModel {
        const model =
            this.selectedModels.find((candidate) => candidate.id === modelId) ??
            this.state.availableModels.find(
                (candidate) => candidate.id === modelId,
            )

        return {
            id: modelId,
            name: model?.name ?? modelId,
        }
    }

    setActiveMessageId(activeMessageId: string | null) {
        this.setState({ activeMessageId })
    }

    setEditMode(messageId: string, mode: 'edit' | 'view') {
        if (this.state.editModes[messageId] === mode) {
            return
        }
        const message = this.state.messages.find(
            (entry) => String(entry.id) === messageId,
        )
        if (mode === 'edit' && message?.llmMessage?.role === 'user') {
            this.messageEditSnapshots.set(
                messageId,
                structuredClone(message.content),
            )
        } else if (mode === 'view') {
            this.messageEditSnapshots.delete(messageId)
        }
        this.setState({
            editModes: {
                ...this.state.editModes,
                [messageId]: mode,
            },
        })
    }

    cancelMessageEdit(messageId: string): void {
        const content = this.messageEditSnapshots.get(messageId)
        if (content == null) {
            return
        }
        this.setState({
            messages: this.state.messages.map((message) =>
                String(message.id) === messageId
                    ? { ...message, content }
                    : message,
            ),
        })
        this.deps.globalLogic
            .getEditor?.(this.getEditorCacheId(messageId))
            ?.setContent(content)
        this.setEditMode(messageId, 'view')
    }

    /** Shows a steer inside the reply it was sent into, as it streams. */
    private addSteeredMessage(
        assistantMessageId: string,
        message: SteeredMessage,
    ): void {
        const steers =
            this.state.steeredMessagesByMessageId[assistantMessageId] ?? []
        if (steers.some((steer) => steer.id === message.id)) return
        this.setState({
            steeredMessagesByMessageId: {
                ...this.state.steeredMessagesByMessageId,
                [assistantMessageId]: [...steers, message],
            },
        })
    }

    private setActiveProviderExecution(execution: AiExecution | undefined) {
        this.activeProviderExecutionId = execution?.id
        const supportsSteering =
            execution?.capabilities?.supportsSteering === true
        if (supportsSteering !== this.state.activeRunSupportsSteering) {
            this.setState({ activeRunSupportsSteering: supportsSteering })
        }
    }

    private clearActiveProviderExecutionIfMatches(executionId: string): void {
        if (this.activeProviderExecutionId === executionId) {
            this.setActiveProviderExecution(undefined)
        }
    }

    private getDraftEditor(messageId: number) {
        return this.deps.globalLogic.getEditor?.(
            this.getEditorCacheId(messageId.toString()),
        )
    }

    private setFollowUpDraftContent(messageId: number, content: JSONContent) {
        this.getDraftEditor(messageId)?.setContent(content)
        this.setState({
            messages: this.state.messages.map((message) =>
                message.id === messageId ? { ...message, content } : message,
            ),
        })
    }

    enqueueFollowUpMessage(messageId: number): string | null {
        const draftMessage = this.state.messages.at(-1)
        if (
            !this.state.isStreaming ||
            !draftMessage ||
            draftMessage.id !== messageId ||
            draftMessage.llmMessage != null
        ) {
            return null
        }

        const content = this.getDraftEditor(messageId)?.getEditorJSONState()
        const preview = extractPlainTextFromEditorNode(content).trim()

        if (!content || !preview) {
            return null
        }

        const queuedMessageId = generateUUID()
        this.setFollowUpDraftContent(messageId, {
            type: 'doc',
            content: [],
        } satisfies JSONContent)
        this.setState({
            queuedFollowUpMessages: [
                ...this.state.queuedFollowUpMessages,
                {
                    id: queuedMessageId,
                    content,
                    prompt: preview,
                    preview: preview.replace(/\s+/g, ' '),
                },
            ],
        })
        return queuedMessageId
    }

    /**
     * Sends the follow-up draft while a reply streams, as T3 Code's composer
     * does (ported from bb18f08c resolveComposerDispatchMode): it steers the
     * running reply by default when the provider can take steering, and
     * queues otherwise; the alternate send (Mod+Enter, Mod-click) does the
     * other one, and always queues when the reply cannot be steered.
     */
    sendFollowUpWhileRunning(messageId: number, alternate: boolean): void {
        const canSteer = this.state.activeRunSupportsSteering
        const steers = canSteer && !alternate
        if (!steers) {
            this.enqueueFollowUpMessage(messageId)
            return
        }
        void this.steerFollowUpDraft(messageId).catch((error) =>
            this.handleQueuedFollowUpSteeringError(error),
        )
    }

    /**
     * Queues the draft and sends it into the running reply at once. When the
     * reply cannot take it, it stays queued.
     */
    async steerFollowUpDraft(messageId: number): Promise<void> {
        const queuedMessageId = this.enqueueFollowUpMessage(messageId)
        if (queuedMessageId == null) return
        await this.steerQueuedFollowUpMessage(queuedMessageId)
    }

    async steerNextQueuedFollowUpMessage(): Promise<void> {
        const nextMessage = this.state.queuedFollowUpMessages[0]
        if (!nextMessage) return
        await this.steerQueuedFollowUpMessage(nextMessage.id)
    }

    reorderQueuedFollowUpMessage(sourceId: string, targetId: string): void {
        if (sourceId === targetId) {
            return
        }

        const messages = [...this.state.queuedFollowUpMessages]
        const sourceIndex = messages.findIndex(
            (message) => message.id === sourceId,
        )
        const targetIndex = messages.findIndex(
            (message) => message.id === targetId,
        )
        if (sourceIndex < 0 || targetIndex < 0) {
            return
        }

        const [message] = messages.splice(sourceIndex, 1)
        messages.splice(targetIndex, 0, message)
        this.setState({ queuedFollowUpMessages: messages })
    }

    dropQueuedFollowUp(
        event: {
            preventDefault: () => void
            dataTransfer: { getData: (format: string) => string }
        },
        targetId: string,
    ): void {
        event.preventDefault()
        const sourceId = event.dataTransfer.getData('text/plain')
        if (sourceId) this.reorderQueuedFollowUpMessage(sourceId, targetId)
    }

    toggleShowAllQueuedFollowUps(): void {
        this.setState({
            showAllQueuedFollowUps: !this.state.showAllQueuedFollowUps,
        })
    }

    removeQueuedFollowUpMessage(messageId: string): void {
        if (this.state.editingQueuedFollowUpId === messageId) {
            this.cancelQueuedFollowUpEdit()
        }
        const queuedFollowUpMessages = this.state.queuedFollowUpMessages.filter(
            (queuedMessage) => queuedMessage.id !== messageId,
        )
        this.setState({
            queuedFollowUpMessages,
            ...(queuedFollowUpMessages.length === 0
                ? { showAllQueuedFollowUps: false }
                : {}),
        })
    }

    /**
     * Edits a queued follow-up in the composer, as T3 Code's
     * useQueuedRunEdit beginEdit (bb18f08c): the thread draft is kept aside,
     * the composer shows the queued message, and the queue row says it is
     * being edited. Editing another message discards the first edit.
     */
    beginQueuedFollowUpEdit(messageId: string): void {
        const queuedMessage = this.state.queuedFollowUpMessages.find(
            (message) => message.id === messageId,
        )
        const draftMessage = this.state.messages.at(-1)
        if (
            !queuedMessage ||
            !draftMessage ||
            draftMessage.llmMessage != null ||
            this.state.steeringQueuedFollowUpId != null
        ) {
            return
        }
        const editor = this.getDraftEditor(draftMessage.id)
        if (this.state.editingQueuedFollowUpId == null) {
            this.queuedFollowUpEditStash =
                editor?.getEditorJSONState() ??
                draftMessage.content ??
                EMPTY_DOC
        }
        this.setFollowUpDraftContent(draftMessage.id, queuedMessage.content)
        this.setState({ editingQueuedFollowUpId: messageId })
        this.setEditMode(draftMessage.id.toString(), 'edit')
        editor?.focusEndWithoutHostScroll(true)
    }

    /**
     * T3 Code's edit-latest shortcut (Alt+ArrowUp at the start of the
     * composer): edits the last queued message. False leaves the key to the
     * editor.
     */
    editLatestQueuedFollowUp(): boolean {
        const latest = this.state.queuedFollowUpMessages.at(-1)
        if (
            !latest ||
            this.state.editingQueuedFollowUpId != null ||
            this.state.steeringQueuedFollowUpId != null
        ) {
            return false
        }
        this.setState({ showAllQueuedFollowUps: true })
        this.beginQueuedFollowUpEdit(latest.id)
        return true
    }

    /** Ends the edit and puts the thread draft back into the composer. */
    private endQueuedFollowUpEdit(): void {
        const draftMessage = this.state.messages.at(-1)
        const stash = this.queuedFollowUpEditStash ?? EMPTY_DOC
        this.queuedFollowUpEditStash = null
        this.setState({ editingQueuedFollowUpId: null })
        if (draftMessage && draftMessage.llmMessage == null) {
            this.setFollowUpDraftContent(draftMessage.id, stash)
            this.getDraftEditor(draftMessage.id)?.focusEndWithoutHostScroll(
                true,
            )
        }
    }

    cancelQueuedFollowUpEdit(): void {
        if (this.state.editingQueuedFollowUpId == null) return
        this.endQueuedFollowUpEdit()
    }

    /**
     * "Update queued message": saves the composer's text into the queued
     * message. An empty composer saves nothing, as in T3 Code.
     */
    saveQueuedFollowUpEdit(): void {
        const editingId = this.state.editingQueuedFollowUpId
        const draftMessage = this.state.messages.at(-1)
        if (editingId == null || !draftMessage) return
        const content = this.getDraftEditor(
            draftMessage.id,
        )?.getEditorJSONState()
        const prompt = extractPlainTextFromEditorNode(content).trim()
        if (!content || !prompt) return
        this.setState({
            queuedFollowUpMessages: this.state.queuedFollowUpMessages.map(
                (message) =>
                    message.id === editingId
                        ? {
                              ...message,
                              content,
                              prompt,
                              preview: prompt.replace(/\s+/g, ' '),
                          }
                        : message,
            ),
        })
        this.endQueuedFollowUpEdit()
    }

    /**
     * The queued message being edited left the queue (sent or steered). As in
     * T3 Code, the queued version goes; a changed edit stays in the composer
     * when the thread draft is empty, and is otherwise discarded with a
     * notice.
     */
    private recoverQueuedFollowUpEdit(left: QueuedFollowUpMessage): void {
        const draftMessage = this.state.messages.at(-1)
        const editContent = draftMessage
            ? (this.getDraftEditor(draftMessage.id)?.getEditorJSONState() ??
              draftMessage.content)
            : undefined
        const editText = extractPlainTextFromEditorNode(editContent).trim()
        const changed = editText !== left.prompt
        const stashEmpty =
            extractPlainTextFromEditorNode(
                this.queuedFollowUpEditStash ?? EMPTY_DOC,
            ).trim().length === 0
        if (changed && stashEmpty && editContent) {
            this.queuedFollowUpEditStash = editContent
        }
        this.endQueuedFollowUpEdit()
        if (changed && !stashEmpty) {
            emitErrorToContentScript({
                logger: this.deps.services.logger,
                events: this.currentInputs.events,
                message:
                    'Queued message is no longer queued. Your unsaved edit was discarded.',
            })
        }
    }

    async steerQueuedFollowUpMessage(messageId: string): Promise<void> {
        const message = this.state.queuedFollowUpMessages.find(
            (queuedMessage) => queuedMessage.id === messageId,
        )
        const runId = this.state.run?.id
        if (
            !message ||
            !runId ||
            !this.state.isStreaming ||
            this.state.steeringQueuedFollowUpId != null ||
            this.state.editingQueuedFollowUpId === messageId
        ) {
            return
        }

        if (this.activeProviderExecutionId !== runId) {
            throw new Error(
                'The active chat could not accept this message. It remains queued.',
            )
        }
        // Like T3 Code, the message stays queued, with its actions disabled,
        // until the running reply has taken it.
        this.setState({ steeringQueuedFollowUpId: messageId })
        try {
            await this.deps.bgModules.aiExecutions.steerExecution(
                runId,
                message.prompt,
            )
        } finally {
            this.setState({ steeringQueuedFollowUpId: null })
        }

        this.removeQueuedFollowUpMessage(messageId)
    }

    handleQueuedFollowUpSteeringError(error: unknown): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'AI chat follow-up steering failed',
                errorClass: 'red',
            },
        })
        const message = error instanceof Error ? error.message : String(error)
        emitErrorToContentScript({
            logger: this.deps.services.logger,
            events: this.currentInputs.events,
            message: `Failed to steer AI chat follow-up: ${message}`,
        })
    }

    private async sendNextQueuedFollowUpMessage(): Promise<void> {
        const nextMessage = this.state.queuedFollowUpMessages[0]
        const draftMessage = this.state.messages.at(-1)
        if (
            !nextMessage ||
            !draftMessage ||
            draftMessage.llmMessage != null ||
            this.state.isStreaming
        ) {
            return
        }

        if (this.state.editingQueuedFollowUpId === nextMessage.id) {
            this.recoverQueuedFollowUpEdit(nextMessage)
        }
        this.setState({
            queuedFollowUpMessages: this.state.queuedFollowUpMessages.slice(1),
        })
        try {
            await this.sendMessage(Number(draftMessage.id), {
                queuedContent: nextMessage.content,
            })
        } catch (error) {
            this.setState({
                queuedFollowUpMessages: [
                    nextMessage,
                    ...this.state.queuedFollowUpMessages,
                ],
            })
            throw error
        }
    }

    setSearchOpen(messageId: string, isOpen: boolean) {
        if (this.state.isSearchOpen[messageId] === isOpen) {
            return
        }
        this.setState({
            isSearchOpen: {
                ...this.state.isSearchOpen,
                [messageId]: isOpen,
            },
        })
    }

    setTagPickerOpen(messageId: string, isOpen: boolean) {
        if (this.state.isTagPickerOpen[messageId] === isOpen) {
            return
        }
        this.setState({
            isTagPickerOpen: {
                ...this.state.isTagPickerOpen,
                [messageId]: isOpen,
            },
        })
    }

    setCopyMenuOpen(messageId: string, isOpen: boolean) {
        if (this.state.isCopyMenuOpen[messageId] === isOpen) {
            return
        }
        this.setState({
            isCopyMenuOpen: {
                ...this.state.isCopyMenuOpen,
                [messageId]: isOpen,
            },
        })
    }

    async handleSearchSelect(
        messageId: string,
        entity: ContentEntity & { searchChunkContext?: SearchChunkContext },
    ) {
        let contentId = entity.id

        const editor = this.deps.globalLogic.getEditor(
            this.getEditorCacheId(messageId),
        )
        if (!editor) {
            return
        }

        this.setSearchOpen(messageId, false)
        editor.focus?.(true)
        await editor.addMention({
            contentId,
            searchChunkContext:
                entity.searchChunkContext != null
                    ? JSON.stringify(entity.searchChunkContext)
                    : undefined,
        })
    }

    async handleTagSelect(messageId: string, tag: TagEntity) {
        const editor = this.deps.globalLogic.getEditor(
            this.getEditorCacheId(messageId),
        )
        if (!editor) {
            return
        }
        editor.focus?.(true)
        await editor.addMention({
            contentId: tag.id,
            tagId: tag.id,
        })
    }

    setActiveEditorId(id: string) {
        const cacheId = this.getEditorCacheId(id)
        this.deps.globalLogic.setActiveEditorId(cacheId)
    }

    async applyPromptTemplate(template: PromptTemplate): Promise<void> {
        const draftMessage = this.getDraftInputMessage()
        if (!draftMessage) {
            return
        }

        const nextContent = getPromptTemplateContent(template)
        const draftMessageId = draftMessage.id.toString()
        const draftEditor = this.deps.globalLogic.getEditor(
            this.getEditorCacheId(draftMessage.id.toString()),
        )
        const mergedContent = appendPromptTemplateToDraftContent(
            draftMessage.content,
            nextContent,
        )

        if (draftEditor?.insertStructuredContentAtCursor != null) {
            draftEditor.insertStructuredContentAtCursor(nextContent, {
                startOnNewLine: true,
            })
            this.handleMessageContentChanged(
                draftMessageId,
                draftEditor.getEditorJSONState(),
            )
        } else {
            this.handleMessageContentChanged(draftMessageId, mergedContent)
            draftEditor?.setContent(mergedContent)
        }

        const templateModel = template.model
        const resolvedModel = templateModel ?? this.defaultChatModel
        const storedSelectedModels = this.aiChatSettings.config.selectedModels
        const shouldAddResolvedModel =
            resolvedModel != null &&
            !storedSelectedModels.some((model) => model.id === resolvedModel.id)
        const nextSelectedModels = shouldAddResolvedModel
            ? [...storedSelectedModels, resolvedModel]
            : storedSelectedModels

        const modelConfig: AIChatModelConfigUpdates = {
            ...(shouldAddResolvedModel
                ? {
                      selectedModels: nextSelectedModels,
                      selectedModelsMode: 'custom' as const,
                  }
                : {}),
            selectedThinkingLevel: template.thinkingLevel ?? null,
        }
        await this.updateAIChatConfig(modelConfig)
        await this.loadSelectedModelMetadata(
            resolvedModel != null ? [resolvedModel.id] : [],
        )
        const source = this.selectedModelSource
        const providerConnection =
            source?.type === 'provider_runtime'
                ? this.state.providerRuntimeConnections.find(
                      (connection) => connection.id === source.connectionId,
                  )
                : undefined
        const selectedModelId =
            templateModel == null || parseModelSelectionValue(templateModel.id)
                ? (templateModel?.id ?? null)
                : providerConnection
                  ? createProviderRuntimeModelSelectionValue(
                        providerConnection.provider,
                        templateModel.id,
                    )
                  : createOpenRouterModelSelectionValue(templateModel.id)
        await this.setSelectedModelId(selectedModelId, modelConfig)
    }

    appendPromptToActiveEditor(promptText: string) {
        const activeEditor = this.deps.globalLogic.getActiveEditor()
        if (!activeEditor) {
            return
        }

        const html = convertPromptTextToHtml(promptText)
        if (html) {
            activeEditor.appendContent(html)
        }
    }

    handleMessageContentChanged(messageId: string, content: JSONContent) {
        const hasChanged = this.state.messages.some(
            (message) =>
                String(message.id) === messageId &&
                JSON.stringify(message.content) !== JSON.stringify(content),
        )
        if (this.isDebugAskAIEnabled) {
            this.deps.services.logger.debug(
                '[AskAI][ai-chat-logic] handleMessageContentChanged',
                {
                    messageId,
                    hasChanged,
                    threadId: this.state.threadId,
                    draftEditorGeneration: this.state.draftEditorGeneration,
                },
            )
        }
        if (!hasChanged) {
            return
        }

        this.setState({
            messages: this.state.messages.map((message) =>
                String(message.id) === messageId
                    ? {
                          ...message,
                          content,
                      }
                    : message,
            ),
        })
    }

    async quoteAssistantMessage(
        messageId: number,
        text: string,
    ): Promise<void> {
        const signal = this.signal
        const threadId = this.state.threadId
        const message = this.state.messages.find(
            (entry) => entry.id === messageId,
        )
        const draft = this.getDraftInputMessage()
        if (!threadId || !message || !draft) {
            throw new Error('The chat is no longer available for quoting')
        }
        if (!message.persistedMessageId) {
            throw new Error(
                'The response must finish saving before it can be quoted',
            )
        }
        this.setEditMode(String(draft.id), 'edit')
        const editorId = this.getEditorCacheId(String(draft.id))
        const editor = await this.waitForEditorReady(editorId)
        if (signal.aborted) return
        if (!editor) throw new Error('The reply editor is not ready')
        this.deps.globalLogic.setActiveEditorId(editorId)
        editor.focusEndWithoutHostScroll(true)
        await editor.addMention({
            contentId: threadId,
            chatMessageId: message.persistedMessageId,
        })
        if (signal.aborted) return
        editor.appendStructuredContent([
            {
                type: 'blockquote',
                content: text.split('\n').map((line) => ({
                    type: 'paragraph',
                    content: line ? [{ type: 'text', text: line }] : [],
                })),
            },
            { type: 'paragraph' },
        ])
        editor.focusEndWithoutHostScroll(true)
    }

    async insertReference(params: Omit<AIChatReferenceRequest, 'id'>) {
        await this.waitForInitialization()

        if (params.contentEntity) {
            this.cacheContentEntities([
                withLocalReferenceDisplayTitleFallback(params.contentEntity),
            ])
        }

        const editor = await this.waitForEditorReady(params.editorId)
        if (!editor) {
            throw new Error(
                `AI chat editor ${params.editorId} was not ready for reference insertion`,
            )
        }

        this.deps.globalLogic.setActiveEditorId(params.editorId)
        await editor.addMention({
            contentId: params.contentEntityId,
            searchChunkContext: params.searchChunkContext,
        })
        editor.focusWithoutHostScroll(true)
    }

    private async continueReadOnlyThreadInNewThread(
        messageId: number,
        options?: Parameters<AIChatLogic['sendMessage']>[1],
    ): Promise<void> {
        const editor =
            this.deps.globalLogic.getEditor?.(
                this.getEditorCacheId(messageId.toString()),
            ) ?? this.deps.globalLogic.getActiveEditor()
        const content =
            options?.queuedContent ??
            (editor != null && editor.isEmpty?.() !== true
                ? editor.getEditorJSONState()
                : null)
        if (content == null) {
            return
        }

        await this.createNewThread()
        await this.sendMessage(1, { ...options, queuedContent: content })
    }

    async sendMessage(
        messageId: number,
        options?: {
            bypassAuthGate?: boolean
            bypassClientActionGate?: boolean
            userActionId?: string
            queuedContent?: JSONContent
        },
    ) {
        const editorId = this.getEditorCacheId(messageId.toString())
        try {
            await this.executeSendMessage(messageId, options)
        } finally {
            if (!this.signal.aborted && !this.state.isStreaming) {
                this.resetComposerInstantExecute(editorId)
            }
        }
    }

    private async executeSendMessage(
        messageId: number,
        options?: {
            bypassAuthGate?: boolean
            bypassClientActionGate?: boolean
            userActionId?: string
            queuedContent?: JSONContent
        },
    ) {
        if (this.state.isHistoryOnlyThread) return
        if (this.isDebugAskAIEnabled) {
            this.deps.services.logger.debug(
                '[AskAI][ai-chat-logic] sendMessage:start',
                {
                    messageId,
                    threadId: this.state.threadId,
                    agentSessionId: this.currentInputs.agentSessionId,
                    authGateState: this.state.authGateState,
                    isStreaming: this.state.isStreaming,
                    messages: this.state.messages.map((message) => ({
                        id: message.id,
                        role: message.llmMessage?.role ?? 'draft',
                    })),
                },
            )
        }
        if (this.state.isStreaming) {
            if (this.isDebugAskAIEnabled) {
                this.deps.services.logger.debug(
                    '[AskAI][ai-chat-logic] sendMessage:blockedStreaming',
                    {
                        messageId,
                    },
                )
            }
            return
        }

        if (this.state.pendingApprovals.length > 0) {
            return
        }

        if (this.state.sendMessageError != null) {
            this.setState({ sendMessageError: null })
        }

        if (
            this.state.authGateState === 'blocked' &&
            options?.bypassAuthGate !== true
        ) {
            if (this.isDebugAskAIEnabled) {
                this.deps.services.logger.debug(
                    '[AskAI][ai-chat-logic] sendMessage:blockedAuthGate',
                    {
                        messageId,
                        authGateState: this.state.authGateState,
                    },
                )
            }
            return
        }

        if (options?.bypassClientActionGate !== true) {
            const isAllowed = this.deps.globalLogic.isActionAllowed({
                showPricingModal: true,
                requiresCredits: false,
            })
            if (!isAllowed) {
                if (this.isDebugAskAIEnabled) {
                    this.deps.services.logger.debug(
                        '[AskAI][ai-chat-logic] sendMessage:blockedClientActionGate',
                        {
                            messageId,
                        },
                    )
                }
                return
            }
        }

        const signal = this.signal
        // Each send without a connected AI provider shows the setup again.
        // The client holds the provider connections and keeps them live, so a
        // connected one sends at once; a failed request still shows its error.
        const providerCheck = hasCachedConnectedAIProvider(
            this.deps.globalLogic,
        )
            ? { status: 'connected' as const }
            : await checkAISubscriptionSetupIfMissing(this.deps.globalLogic, {
                  signal,
              })
        if (signal.aborted) return
        if (providerCheck.status === 'setup-shown') {
            return
        }
        if (providerCheck.status === 'error') {
            if (!providerCheck.alreadyCaptured) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error: providerCheck.error,
                    options: {
                        context: 'AI chat provider connection check failed',
                        errorClass: 'red',
                    },
                })
            }
            this.setState({
                loadState: 'error',
                sendMessageError: providerCheck.message,
            })
            return
        }

        if (
            this.readOnlyLoadedThreadId != null &&
            this.state.threadId === this.readOnlyLoadedThreadId
        ) {
            await this.continueReadOnlyThreadInNewThread(messageId, options)
            return
        }

        // Ask can run before the default model loads.
        const initRequestId = ++this.latestStreamRequestId
        const initWait = await runViewerTask({
            name: 'aiChatWaitForInitialization',
            signal,
            deps: this.deps,
            work: () => this.waitForInitialization(),
        })
        if (
            initWait.kind === 'interrupted' ||
            signal.aborted ||
            initRequestId !== this.latestStreamRequestId
        ) {
            return
        }
        let { mode, messages } = this.state

        // Check if we're editing an existing message (going back in chat history)
        const targetIndex = messages.findIndex((msg) => msg.id === messageId)
        const targetMessage = messages[targetIndex]
        const isExistingMessage = targetMessage?.llmMessage != null
        // A message the provider never accepted is not in the saved
        // conversation. Restart at the first later saved user message, or,
        // when there is none, send it as a new turn after the saved ones.
        const persistedRestartMessageId = isExistingMessage
            ? (targetMessage.persistedMessageId ??
              messages
                  .slice(targetIndex + 1)
                  .find(
                      (message) =>
                          message.llmMessage?.role === 'user' &&
                          message.persistedMessageId != null,
                  )?.persistedMessageId)
            : undefined
        const isProviderRestart = persistedRestartMessageId != null
        const conversationRestart: AIChatStreamRequest['conversationRestart'] =
            isProviderRestart && persistedRestartMessageId
                ? {
                      messageId: persistedRestartMessageId,
                      expectedRevision: this.state.providerConversationRevision,
                  }
                : undefined
        const restartFromConversationMessageIndex =
            isExistingMessage && !isProviderRestart
                ? messages
                      .slice(0, targetIndex)
                      .filter((message) => message.llmMessage != null).length
                : undefined

        if (
            conversationRestart != null ||
            restartFromConversationMessageIndex != null
        ) {
            messages = messages.slice(0, targetIndex + 1)
            if (!conversationRestart) {
                this.setState({
                    messages,
                    editModes: initializeEditModes(messages),
                })
            }
        }

        this.setState({
            loadState: 'running',
            isStreaming: true,
            streamingStage: 'gathering-context',
            referencePersistenceState: 'pristine',
            referencePersistenceLastError: null,
            referencePersistenceStats: null,
        })

        const getEditor = this.deps.globalLogic.getEditor?.bind(
            this.deps.globalLogic,
        )
        const targetEditor = options?.queuedContent
            ? undefined
            : (getEditor?.(this.getEditorCacheId(messageId.toString())) ??
              this.deps.globalLogic.getActiveEditor())
        const activeEditor = targetEditor
        if (this.isDebugAskAIEnabled) {
            this.deps.services.logger.debug(
                '[AskAI][ai-chat-logic] sendMessage:resolvedEditor',
                {
                    messageId,
                    expectedEditorId: this.getEditorCacheId(
                        messageId.toString(),
                    ),
                    hasExpectedEditor:
                        getEditor?.(
                            this.getEditorCacheId(messageId.toString()),
                        ) != null,
                    hasActiveEditor:
                        this.deps.globalLogic.getActiveEditor() != null,
                    hasSelectedEditor: activeEditor != null,
                    selectedEditorIsEmpty: activeEditor?.isEmpty?.(),
                },
            )
        }
        if (
            !options?.queuedContent &&
            (!activeEditor || activeEditor.isEmpty?.())
        ) {
            this.setState({
                loadState: 'pristine',
                isStreaming: false,
                streamingStage: null,
            })
            throw new Error('Cannot send an empty AI chat message')
        }

        const currentMessageId = messageId
        const streamingMessageId = currentMessageId + 1
        const streamingMessage: ChatMessageEntity = {
            id: streamingMessageId,
            content: { type: 'doc', content: [] },
        }
        const newEditorId = currentMessageId + 2
        // A queued follow-up is sent from the queue, not from the draft, so
        // the user's draft moves on to the next composer, as in T3 Code.
        const carriedDraftContent: JSONContent | undefined =
            options?.queuedContent
                ? (getEditor?.(
                      this.getEditorCacheId(messageId.toString()),
                  )?.getEditorJSONState() ?? targetMessage?.content)
                : undefined
        const newEditorMessage: ChatMessageEntity = {
            id: newEditorId,
            content: carriedDraftContent ?? { type: 'doc', content: [] },
        }
        this.setEditMode(messageId.toString(), 'edit')

        const editorJsonContent =
            options?.queuedContent ?? activeEditor?.getEditorJSONState()
        if (!editorJsonContent) {
            this.setState({
                loadState: 'pristine',
                isStreaming: false,
                streamingStage: null,
            })
            throw new Error('No JSON content in editor found')
        }
        const previousThreadId = this.state.threadId
        const previousAgentChat = getAgentChatState(this.state)
        const previousEditModes = this.state.editModes
        const previousIsSearchOpen = this.state.isSearchOpen
        const previousIsTagPickerOpen = this.state.isTagPickerOpen
        const previousIsCopyMenuOpen = this.state.isCopyMenuOpen
        const threadId = previousThreadId ?? this.generateThreadId()

        const currentMessages = [...messages]
        const indexToUpdate = currentMessages.findIndex(
            (m) => m.id === messageId,
        )
        const plainText =
            extractPlainTextFromEditorNode(editorJsonContent).trim()
        const optimisticMessageToSave: ChatMessageEntity = {
            id: messageId,
            persistedMessageId: targetMessage?.persistedMessageId,
            content: editorJsonContent,
            llmMessage: {
                role: 'user',
                content: 'User Request: ' + plainText,
            },
        }

        if (indexToUpdate !== -1) {
            currentMessages[indexToUpdate] = optimisticMessageToSave
        }

        // A model the client already knows is unusable answers with its error
        // at once, without a working run.
        const sendModelError = conversationRestart
            ? null
            : this.getSendModelErrorFor(this.liveViewSource())
        if (sendModelError) {
            if (
                sendModelError.errorCode !== AUTHENTICATION_REQUIRED_ERROR_CODE
            ) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error: sendModelError,
                    options: {
                        context: 'AI chat send without a usable model',
                        errorClass: 'red',
                    },
                })
            }
            const failedMessages: ChatMessageEntity[] = [
                ...currentMessages,
                {
                    ...streamingMessage,
                    llmMessage: { role: 'assistant', content: '' },
                    error: sendModelError.message,
                    ...(sendModelError.errorCode
                        ? { errorCode: sendModelError.errorCode }
                        : {}),
                },
                newEditorMessage,
            ]
            this.setState({
                loadState: 'pristine',
                isStreaming: false,
                streamingStage: null,
                messages: failedMessages,
                editModes: initializeEditModes(failedMessages),
                isSearchOpen: initializeSearchStates(failedMessages),
                isTagPickerOpen: initializeTagPickerStates(failedMessages),
                isCopyMenuOpen: initializeCopyMenuStates(failedMessages),
            })
            return
        }

        const nextMessages = [
            ...currentMessages,
            streamingMessage,
            newEditorMessage,
        ]
        const nextEditModes = initializeEditModes(nextMessages)
        const agentChat: AgentChatState = {
            ...createInitialAgentChatState(),
            activityStartedAt: new Date().toISOString(),
            connectionStatus: 'starting',
        }

        const session = this.createStreamSession({
            threadId,
            isConversationRestart: conversationRestart != null,
        })
        this.syncAgentActivityClock(agentChat)
        this.setState({
            threadId,
            messages: conversationRestart
                ? this.state.messages.map((message) =>
                      message.id === messageId
                          ? { ...message, content: editorJsonContent }
                          : message,
                  )
                : nextMessages,
            isStreaming: true,
            ...(!conversationRestart
                ? {
                      editModes: nextEditModes,
                      isSearchOpen: initializeSearchStates(nextMessages),
                      isTagPickerOpen: initializeTagPickerStates(nextMessages),
                      isCopyMenuOpen: initializeCopyMenuStates(nextMessages),
                  }
                : {}),
            ...getAgentChatState(agentChat),
            agentActivityNowMs: Date.now(),
            isAgentActivityHistoryExpanded: false,
            expandedAgentActivitySectionIds: {},
        })
        this.currentInputs.onAgentSessionChange?.(threadId)

        let preparedReferenceContext: PreparedAgentReferenceContext
        try {
            const preparedContextResult = await runViewerTask({
                name: 'aiChatPrepareAgentReferenceContext',
                signal: session.viewSignal,
                deps: this.deps,
                work: () =>
                    this.prepareAgentReferenceContext({
                        editorContentJson: editorJsonContent,
                    }),
            })
            if (
                preparedContextResult.kind === 'interrupted' ||
                !this.isActiveStreamSession(session)
            ) {
                this.disposeSession(session)
                return
            }
            preparedReferenceContext = preparedContextResult.value
        } catch (error) {
            if (!this.isActiveStreamSession(session)) {
                this.disposeSession(session)
                return
            }
            this.disposeSession(session)
            this.syncAgentActivityClock(previousAgentChat)
            this.setState({
                threadId: previousThreadId,
                messages: conversationRestart ? this.state.messages : messages,
                ...(!conversationRestart
                    ? {
                          editModes: previousEditModes,
                          isSearchOpen: previousIsSearchOpen,
                          isTagPickerOpen: previousIsTagPickerOpen,
                          isCopyMenuOpen: previousIsCopyMenuOpen,
                      }
                    : {}),
                ...previousAgentChat,
                isAgentActivityHistoryExpanded: false,
                expandedAgentActivitySectionIds: {},
            })
            this.currentInputs.onAgentSessionChange?.(previousThreadId)
            this.handleSendMessageError(
                error,
                'AI chat initialization or reference preparation failed before agent start',
            )
            return
        }

        if (
            activeEditor &&
            preparedReferenceContext.editorContentJson !== editorJsonContent
        ) {
            activeEditor.setContent(preparedReferenceContext.editorContentJson)
        }
        const messageToSave: ChatMessageEntity = {
            id: messageId,
            persistedMessageId: targetMessage?.persistedMessageId,
            content: preparedReferenceContext.editorContentJson,
            llmMessage: {
                role: 'user',
                content: 'User Request: ' + plainText,
            },
        }

        if (indexToUpdate !== -1) {
            currentMessages[indexToUpdate] = messageToSave
        }

        const pendingMessages = [
            ...currentMessages,
            streamingMessage,
            newEditorMessage,
        ]
        this.setState({
            messages: conversationRestart
                ? this.state.messages.map((message) =>
                      message.id === messageId
                          ? {
                                ...message,
                                content:
                                    preparedReferenceContext.editorContentJson,
                            }
                          : message,
                  )
                : pendingMessages,
        })

        const request: AIChatStreamRequest = {
            userActionId: options?.userActionId ?? generateUUID(),
            modelSelection: this.selectedModelSelection,
            threadId,
            messageId,
            mode,
            thinkingLevel: this.selectedThinkingLevel,
            speed: this.selectedSpeed,
            includeWebResults: this.getIncludeWebResultsFor(
                this.liveViewSource(),
            ),
            editorContentJson: preparedReferenceContext.editorContentJson,
            additionalSelectedContentIds:
                preparedReferenceContext.additionalSelectedContentIds,
            unsavedReferences: preparedReferenceContext.unsavedReferences,
            conversationRestart,
            restartFromConversationMessageIndex,
        }

        try {
            await this.performStreamWithSession(
                session,
                request,
                conversationRestart ? pendingMessages : undefined,
            )
        } catch (error) {
            if (
                readStreamTermination(session) !== null ||
                session.requestId !== this.latestStreamRequestId ||
                this.signal.aborted ||
                session.ownerViewSignal !== this.signal
            ) {
                return
            }
            this.handleSendMessageError(
                error,
                'AI chat streaming execution failed',
            )
            return
        }
    }

    private prepareAgentReferenceContext(params: {
        editorContentJson: JSONContent
    }): Effect.Effect<PreparedAgentReferenceContext, unknown> {
        return prepareAgentReferenceContextEffect({
            editorContentJson: params.editorContentJson,
            globalLogic: this.deps.globalLogic,
            liveGlobalState: this.getLiveGlobalState(),
            services: this.deps.services,
            signal: this.signal,
            resolveContentEntityByAnyId: (id) =>
                this.resolveContentEntityByAnyId(id),
            getCurrentPageContentId: () =>
                this.getCurrentPageThreadHistoryContentId(),
        })
    }

    private reportReferencePersistenceError(
        error: unknown,
        context: string,
    ): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context,
                errorClass: 'red',
            },
        })
        const message = error instanceof Error ? error.message : String(error)
        emitErrorToContentScript({
            logger: this.deps.services.logger,
            events: this.currentInputs.events,
            message: `Failed to persist AI chat references: ${message}`,
        })
    }

    async buildConversationContext(
        messages: ChatMessageEntity[],
    ): Promise<OpenRouterMessage[]> {
        return messages.map((m) => ({
            role: m.llmMessage?.role || 'user',
            content:
                (m.llmMessage?.role === 'user' ? 'User request: ' : '') +
                getTextContent(m.content),
        }))
    }

    private createStreamSession(params: {
        threadId: string
        isConversationRestart: boolean
    }): ActiveChatStreamSession {
        if (this.activeStreamSession) {
            this.detachActiveStream()
        } else {
            this.stoppingStreamSession = null
        }
        const session = createChatStreamSession({
            requestId: ++this.latestStreamRequestId,
            threadId: params.threadId,
            ownerViewSignal: this.signal,
            isConversationRestart: params.isConversationRestart,
        })
        this.activeStreamSession = session
        return session
    }

    private isActiveStreamSession(session: ActiveChatStreamSession): boolean {
        return (
            this.activeStreamSession === session &&
            readStreamTermination(session) === null &&
            session.requestId === this.latestStreamRequestId &&
            session.threadId === this.state.threadId &&
            !this.signal.aborted &&
            session.ownerViewSignal === this.signal
        )
    }

    private ensureSessionActiveOrThrowStop(
        session: ActiveChatStreamSession,
    ): boolean {
        const termination = readStreamTermination(session)
        if (termination === 'explicit-stop') {
            throw new Error(USER_STOPPED_RESPONSE_MESSAGE)
        }
        return (
            termination !== 'view-release' &&
            this.isActiveStreamSession(session)
        )
    }

    private canStoppedSessionUpdateView(
        session: ActiveChatStreamSession,
    ): boolean {
        return (
            this.stoppingStreamSession === session &&
            readStreamTermination(session) === 'explicit-stop' &&
            session.requestId === this.latestStreamRequestId &&
            !this.signal.aborted &&
            session.ownerViewSignal === this.signal
        )
    }

    private clearStreamSessionIfMatches(
        session: ActiveChatStreamSession,
    ): void {
        if (this.activeStreamSession === session) {
            this.activeStreamSession = null
        }
        if (this.stoppingStreamSession === session) {
            this.stoppingStreamSession = null
        }
    }

    private disposeSession(session: ActiveChatStreamSession): void {
        this.closeProviderIteratorForSession(session)
        disposeChatStreamSession(session)
        this.clearStreamSessionIfMatches(session)
    }

    private captureStreamShutdownError(error: unknown): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'AI chat stream shutdown failed',
                errorClass: 'yellow',
            },
        })
    }

    private closeProviderIteratorForSession(
        session: ActiveChatStreamSession,
    ): void {
        closeProviderIterator({
            session,
            onError: (error) => this.captureStreamShutdownError(error),
        })
    }

    private async cancelExecutionDirect(executionId: string): Promise<void> {
        try {
            await this.deps.bgModules.aiExecutions.cancelExecution(executionId)
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'AI chat execution cancellation failed',
                    errorClass: 'red',
                },
            })
            if (!this.signal.aborted) {
                const message =
                    error instanceof Error ? error.message : String(error)
                emitErrorToContentScript({
                    logger: this.deps.services.logger,
                    events: this.currentInputs.events,
                    message: `Failed to stop AI chat response: ${message}`,
                })
            }
        }
    }

    private async cancelExecutionForSession(
        session: ActiveChatStreamSession,
        executionId: string,
    ): Promise<void> {
        if (session.cancelledExecutionId === executionId) {
            return
        }
        session.cancelledExecutionId = executionId
        await this.cancelExecutionDirect(executionId)
    }

    /**
     * Detaches the active viewer stream without cancelling any submitted
     * provider execution. Used on view cleanup and thread switches.
     */
    private detachActiveStream(): void {
        this.latestStreamRequestId++
        const session = this.activeStreamSession
        this.activeStreamSession = null
        this.stoppingStreamSession = null
        this.setActiveProviderExecution(undefined)

        if (session) {
            session.termination = 'view-release'
            session.preservePartialResponse = false
            disposeChatStreamSession(session)
            this.closeProviderIteratorForSession(session)
        }

        if (
            this.state.isStreaming ||
            this.state.streamingMarkdown != null ||
            this.state.streamingReasoning != null ||
            this.state.streamingStage != null
        ) {
            this.setState({
                isStreaming: false,
                streamingMarkdown: null,
                streamingReasoning: null,
                streamingStage: null,
                ...(this.state.loadState === 'running'
                    ? { loadState: 'pristine' }
                    : {}),
            })
        }
    }

    async stopStream(options?: { preservePartialResponse?: boolean }) {
        const session = this.activeStreamSession
        const shouldPreservePartialResponse =
            options?.preservePartialResponse === true && this.state.isStreaming

        if (session == null && this.stoppingStreamSession != null) {
            if (!shouldPreservePartialResponse) {
                this.stoppingStreamSession = null
                this.latestStreamRequestId++
                this.setState({
                    isStreaming: false,
                    streamingMarkdown: null,
                    streamingReasoning: null,
                    streamingStage: null,
                })
            }
            return
        }

        const activeRunId = this.state.isStreaming
            ? this.state.run?.id
            : undefined
        const activeProviderExecutionId =
            session?.providerExecutionId ?? this.activeProviderExecutionId
        const isPreparingSubmission =
            this.state.isStreaming &&
            !session?.streamStarted &&
            !activeRunId &&
            !activeProviderExecutionId

        this.activeStreamSession = null
        this.setActiveProviderExecution(undefined)

        if (session) {
            session.termination = 'explicit-stop'
            session.preservePartialResponse = shouldPreservePartialResponse
            this.stoppingStreamSession =
                shouldPreservePartialResponse && !isPreparingSubmission
                    ? session
                    : null
            if (!shouldPreservePartialResponse) {
                this.latestStreamRequestId++
            }
        } else {
            this.stoppingStreamSession = null
            this.latestStreamRequestId++
        }

        if (isPreparingSubmission) {
            const agentChat: AgentChatState = {
                ...getAgentChatState(this.state),
                connectionStatus: 'idle',
                activityCompletedAt: new Date().toISOString(),
            }
            this.syncAgentActivityClock(agentChat)
            const messages = [...this.state.messages]
            const assistantIndex = messages.length - 2
            if (
                shouldPreservePartialResponse &&
                !session?.isConversationRestart &&
                messages[assistantIndex]
            ) {
                messages[assistantIndex] = {
                    ...messages[assistantIndex],
                    llmMessage: {
                        role: 'assistant',
                        content: '',
                    },
                    error: USER_STOPPED_RESPONSE_MESSAGE,
                }
            }
            this.setState({ ...agentChat, messages, loadState: 'pristine' })
        }

        if (!shouldPreservePartialResponse || isPreparingSubmission) {
            this.setState({
                isStreaming: false,
                streamingMarkdown: null,
                streamingReasoning: null,
                streamingStage: null,
            })
        }

        if (session) {
            disposeChatStreamSession(session)
            this.closeProviderIteratorForSession(session)
        }

        if (activeProviderExecutionId) {
            if (session) {
                await this.cancelExecutionForSession(
                    session,
                    activeProviderExecutionId,
                )
            } else {
                await this.cancelExecutionDirect(activeProviderExecutionId)
            }
        }
    }

    private resolveContentEntityByAnyId(
        id: string,
        contentEntities = this.getLiveGlobalState().contentEntities,
    ): ContentEntity | undefined {
        return resolveContentEntityByAnyId({ id, contentEntities })
    }

    private async waitForEditorReady(
        editorId: string,
        options?: {
            requireEmpty?: boolean
        },
    ): Promise<MemexEditorRef | null> {
        if (typeof this.deps.globalLogic.waitForEditor === 'function') {
            return this.deps.globalLogic.waitForEditor(editorId, {
                requireReady: true,
                requireEmpty: options?.requireEmpty,
            })
        }

        const editor = this.deps.globalLogic.getEditor(editorId)
        if (!editor) {
            return null
        }
        if (typeof editor.isReady === 'function' && !editor.isReady()) {
            return null
        }
        if (options?.requireEmpty === true && !editor.isEmpty()) {
            return null
        }

        return editor
    }

    async performStream(
        requestOrMessages: AIChatStreamRequest | OpenRouterMessage[],
        _mode?: 'fast' | 'deep',
        pendingMessages?: ChatMessageEntity[],
    ) {
        if (Array.isArray(requestOrMessages)) {
            throw new Error(
                'Legacy performStream message arrays are no longer supported',
            )
        }

        const session = this.createStreamSession({
            threadId: requestOrMessages.threadId,
            isConversationRestart: Boolean(pendingMessages),
        })
        await this.performStreamWithSession(
            session,
            requestOrMessages,
            pendingMessages,
        )
    }

    private async performStreamWithSession(
        session: ActiveChatStreamSession,
        request: AIChatStreamRequest,
        pendingMessages?: ChatMessageEntity[],
    ) {
        const isCurrentRequest = () => this.isActiveStreamSession(session)
        const currentMessages = [...(pendingMessages ?? this.state.messages)]
        const streamingMessageIndex = currentMessages.length - 2
        let streamingMessage = currentMessages[streamingMessageIndex]
        if (!streamingMessage) {
            this.disposeSession(session)
            throw new Error('Streaming message not found')
        }
        if (!isCurrentRequest()) {
            this.disposeSession(session)
            return
        }
        let streamBuffer = new MarkdownStreamBuffer()
        let promptReferenceIdsByNumber = new Map<number, string>()
        let firstToken = false
        let streamedReasoning = ''
        this.setState({ streamingMarkdown: null, streamingReasoning: null })
        const completionEventRef: {
            current: Extract<AIChatStreamEvent, { type: 'complete' }> | null
        } = {
            current: null,
        }
        const summarizeSourceUrls = new Set<string>()
        let summarizeStarted = false
        let executionAccepted = false
        try {
            if (!this.ensureSessionActiveOrThrowStop(session)) {
                return
            }

            const handleExecutionAccepted = async (execution: AiExecution) => {
                executionAccepted = true
                const conversationRevision =
                    execution.request.metadata?.conversationRevision
                const persistedIdsByViewId = new Map([
                    [request.messageId, `${execution.id}:user`],
                    [streamingMessage.id, `${execution.id}:assistant`],
                ])
                for (const [index, message] of currentMessages.entries()) {
                    const persistedMessageId = persistedIdsByViewId.get(
                        message.id,
                    )
                    if (persistedMessageId) {
                        currentMessages[index] = {
                            ...message,
                            persistedMessageId,
                        }
                    }
                }
                streamingMessage = currentMessages[streamingMessageIndex]
                if (
                    !isCurrentRequest() &&
                    !(
                        session.preservePartialResponse &&
                        this.canStoppedSessionUpdateView(session) &&
                        request.threadId === this.state.threadId
                    )
                ) {
                    return
                }
                const acceptedEditModes = initializeEditModes(currentMessages)
                this.setState({
                    providerConversationRevision:
                        typeof conversationRevision === 'number'
                            ? conversationRevision
                            : undefined,
                    messages: pendingMessages
                        ? [...currentMessages]
                        : this.state.messages.map((message) => {
                              const persistedMessageId =
                                  persistedIdsByViewId.get(message.id)
                              return persistedMessageId
                                  ? { ...message, persistedMessageId }
                                  : message
                          }),
                    ...(pendingMessages
                        ? {
                              editModes: acceptedEditModes,
                              isSearchOpen:
                                  initializeSearchStates(currentMessages),
                              isTagPickerOpen:
                                  initializeTagPickerStates(currentMessages),
                              isCopyMenuOpen:
                                  initializeCopyMenuStates(currentMessages),
                          }
                        : {}),
                })
            }

            const appendChunk = (chunk: string) => {
                if (!chunk) {
                    return
                }

                streamBuffer.append(chunk)
                const streamingMarkdown =
                    replacePromptReferencesWithStoredTokens(
                        streamBuffer.getFullContent(),
                        {
                            getContentIdForRefNumber: (number) =>
                                promptReferenceIdsByNumber.get(number),
                        },
                    )
                for (const referenceId of extractStoredReferenceIds(
                    streamingMarkdown,
                )) {
                    this.ensureReferenceCounterForRenderedContentId(referenceId)
                }
                if (!firstToken && streamingMarkdown.trim()) {
                    firstToken = true
                    this.setState({ loadState: 'success', streamingMarkdown })
                    return
                }
                this.setState({ streamingMarkdown })
            }

            const handleStreamEvent = (token: AIChatStreamEvent) => {
                if (!this.ensureSessionActiveOrThrowStop(session)) {
                    return
                }

                if (token?.type === 'references') {
                    this.cacheContentEntities(token.references)
                    for (const reference of token.references) {
                        if (
                            reference.url &&
                            resolveOnboardingSummarizeSubstepId(reference.url)
                        ) {
                            summarizeSourceUrls.add(reference.url)
                        }
                    }
                    promptReferenceIdsByNumber = new Map(
                        token.references.map((reference, index) => [
                            index + 1,
                            getRuntimeReferenceIdForEntity(reference),
                        ]),
                    )
                    const existingReferenceIds = [
                        ...new Set([
                            ...this.state.existingReferenceIds,
                            ...token.references.flatMap((reference) =>
                                getEntityLookupIds(reference),
                            ),
                        ]),
                    ]
                    const resolvedReferenceIds = new Set(existingReferenceIds)
                    const missingReferenceIds =
                        this.state.missingReferenceIds.filter(
                            (referenceId) =>
                                !resolvedReferenceIds.has(referenceId) &&
                                !resolvedReferenceIds.has(
                                    this.normalizeRuntimeReferenceId(
                                        referenceId,
                                    ),
                                ),
                        )

                    this.setState({
                        existingReferenceIds,
                        missingReferenceIds,
                        streamingStage: 'getting-answers',
                    })
                    return
                }

                if (token?.type === 'reset') {
                    streamBuffer = new MarkdownStreamBuffer()
                    this.setState({ streamingMarkdown: null })
                    return
                }

                if (token?.type === 'reasoning') {
                    streamedReasoning += token.content
                    this.setState({ streamingReasoning: streamedReasoning })
                    return
                }

                if (token?.type === 'complete') {
                    completionEventRef.current = token
                    return
                }

                if (
                    token != null &&
                    typeof token === 'object' &&
                    'error' in token &&
                    typeof token.error === 'string'
                ) {
                    const streamError = new Error(token.error) as Error & {
                        errorCode?: string
                    }
                    if (
                        'errorCode' in token &&
                        typeof token.errorCode === 'string' &&
                        token.errorCode
                    ) {
                        streamError.errorCode = token.errorCode
                    }
                    throw streamError
                }

                const chunk = this.normalizeStreamChunk(token)

                if (!chunk) {
                    return
                }

                if (!summarizeStarted) {
                    summarizeStarted = true
                    for (const url of summarizeSourceUrls) {
                        void this.deps.bgModules.onboarding
                            .trackSummarizeStart({ url })
                            .catch((error) => {
                                this.deps.bgModules.errorHandling.events.emitDetached(
                                    {
                                        type: 'captureError',
                                        error,
                                        options: {
                                            context:
                                                'onboarding summary progress',
                                            errorClass: 'red',
                                        },
                                    },
                                )
                            })
                    }
                }

                appendChunk(chunk)
            }

            session.streamStarted = true
            await this.runAgentChat(session, request, {
                onExecutionAccepted: handleExecutionAccepted,
                onEvent: handleStreamEvent,
            })

            if (!this.ensureSessionActiveOrThrowStop(session)) {
                return
            }

            const rawAssistantContent = streamBuffer.getFullContent()
            const jsonContent = this.buildAssistantContentFromMarkdown(
                rawAssistantContent,
                promptReferenceIdsByNumber,
            )
            const assistantContentWithStoredReferences =
                replacePromptReferencesWithStoredTokens(rawAssistantContent, {
                    getContentIdForRefNumber: (refNumber) =>
                        promptReferenceIdsByNumber.get(refNumber),
                })

            currentMessages[streamingMessageIndex] = {
                ...streamingMessage,
                content: jsonContent,
                llmMessage: {
                    role: 'assistant',
                    content: assistantContentWithStoredReferences,
                },
            }

            const hydratedReferenceIdMap =
                completionEventRef.current?.hydratedReferenceIdMap ?? {}
            if (Object.keys(hydratedReferenceIdMap).length > 0) {
                for (
                    let index = 0;
                    index < currentMessages.length;
                    index += 1
                ) {
                    const message = currentMessages[index]
                    if (!message || isEmptyJsonDoc(message.content)) {
                        continue
                    }

                    currentMessages[index] = {
                        ...message,
                        content: rewriteContentIdsInEditorContent(
                            message.content,
                            hydratedReferenceIdMap,
                        ),
                        llmMessage: message.llmMessage
                            ? {
                                  ...message.llmMessage,
                                  content:
                                      rewriteStoredReferenceIdsInOpenRouterContent(
                                          message.llmMessage.content,
                                          hydratedReferenceIdMap,
                                      ),
                              }
                            : message.llmMessage,
                    }
                }
            }

            const activityCompletedAtMs = Date.now()
            const completedAgentChat = this.completeAgentActivity(
                getAgentChatState(this.state),
                activityCompletedAtMs,
            )
            this.syncAgentActivityClock(completedAgentChat, false)
            this.setState({
                messages: currentMessages,
                isStreaming: false,
                streamingMarkdown: null,
                streamingReasoning: null,
                ...(streamedReasoning.trim()
                    ? {
                          reasoningByMessageId: {
                              ...this.state.reasoningByMessageId,
                              [streamingMessage.id.toString()]:
                                  streamedReasoning,
                          },
                      }
                    : {}),
                streamingStage: null,
                ...getAgentChatState(completedAgentChat),
                agentActivityNowMs: activityCompletedAtMs,
                editModes: initializeEditModes(currentMessages),
                isSearchOpen: initializeSearchStates(currentMessages),
                isTagPickerOpen: initializeTagPickerStates(currentMessages),
                isCopyMenuOpen: initializeCopyMenuStates(currentMessages),
            })

            if (completionEventRef.current) {
                this.setState({
                    referencePersistenceState: 'running',
                    referencePersistenceLastError: null,
                    referencePersistenceStats: null,
                })

                this.setState({
                    referencePersistenceState: 'success',
                    referencePersistenceLastError: null,
                    referencePersistenceStats: null,
                })
            }
        } catch (err) {
            const termination = readStreamTermination(session)
            if (termination === 'view-release') {
                return
            }
            const wasStoppedByUser = termination === 'explicit-stop'
            const canFinalizeStoppedView =
                wasStoppedByUser &&
                session.preservePartialResponse &&
                this.canStoppedSessionUpdateView(session) &&
                request.threadId === this.state.threadId
            if (pendingMessages && !executionAccepted) {
                if (canFinalizeStoppedView) {
                    this.clearStreamSessionIfMatches(session)
                    this.setState({
                        isStreaming: false,
                        loadState: 'success',
                        streamingMarkdown: null,
                        streamingReasoning: null,
                        streamingStage: null,
                    })
                    return
                }
                if (!isCurrentRequest()) return
                throw err
            }
            if (!isCurrentRequest() && !canFinalizeStoppedView) return
            if (!wasStoppedByUser)
                this.deps.services.logger.error(
                    'Failed to stream chat response',
                    { error: err },
                )
            const rawErrorText = wasStoppedByUser
                ? USER_STOPPED_RESPONSE_MESSAGE
                : err instanceof Error
                  ? err.message
                  : 'Unexpected error while streaming response'
            const errorCode =
                err instanceof Error
                    ? ((
                          err as Error & {
                              errorCode?: unknown
                              code?: unknown
                          }
                      ).errorCode ??
                      (
                          err as Error & {
                              errorCode?: unknown
                              code?: unknown
                          }
                      ).code)
                    : undefined
            const isMemexCreditError = matchesMemexCreditError(
                rawErrorText,
                errorCode,
            )
            // Missing credits and a provider sign-in that needs renewing are
            // the user's to fix and are shown on the reply; report the rest.
            if (
                !wasStoppedByUser &&
                !isMemexCreditError &&
                errorCode !== AUTHENTICATION_REQUIRED_ERROR_CODE
            ) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error: err,
                    options: {
                        context: 'AI chat streaming response failed',
                        errorClass: 'red',
                    },
                })
            }
            const errorText = isMemexCreditError
                ? this.insufficientCreditsDisplayMessage
                : rawErrorText
            const trailingDraftMessageIndex = currentMessages.length - 1
            const streamDraft = currentMessages[trailingDraftMessageIndex]
            const liveDraft = this.state.messages.at(-1)
            const trailingDraftMessage =
                liveDraft &&
                liveDraft.id === streamDraft?.id &&
                liveDraft.llmMessage == null
                    ? liveDraft
                    : streamDraft

            const rawAssistantContent = streamBuffer.getFullContent()
            const assistantContent = replacePromptReferencesWithStoredTokens(
                rawAssistantContent,
                {
                    getContentIdForRefNumber: (refNumber) =>
                        promptReferenceIdsByNumber.get(refNumber),
                },
            )
            const partialAssistantContent =
                rawAssistantContent.trim().length > 0
                    ? this.buildAssistantContentFromMarkdown(
                          rawAssistantContent,
                          promptReferenceIdsByNumber,
                      )
                    : undefined

            const errorMessage: ChatMessageEntity = {
                ...(partialAssistantContent && trailingDraftMessage
                    ? trailingDraftMessage
                    : streamingMessage),
                content: EMPTY_DOC,
                llmMessage: {
                    role: 'assistant',
                    content: '',
                },
                error: errorText,
            }

            if (typeof errorCode === 'string') {
                errorMessage.errorCode = errorCode
            } else if (isMemexCreditError) {
                errorMessage.errorCode = INSUFFICIENT_CREDITS_ERROR_CODE
            }

            if (partialAssistantContent && trailingDraftMessage) {
                currentMessages[streamingMessageIndex] = {
                    ...streamingMessage,
                    content: partialAssistantContent,
                    llmMessage: {
                        role: 'assistant',
                        content: assistantContent,
                    },
                }
                currentMessages[trailingDraftMessageIndex] = errorMessage
                currentMessages.push({
                    id:
                        currentMessages.reduce(
                            (maxId, message) =>
                                Math.max(maxId, Number(message.id)),
                            0,
                        ) + 1,
                    content: trailingDraftMessage.content,
                })
            } else {
                currentMessages[streamingMessageIndex] = errorMessage
                if (trailingDraftMessage) {
                    currentMessages[trailingDraftMessageIndex] =
                        trailingDraftMessage
                }
            }

            if (
                (!isCurrentRequest() && !canFinalizeStoppedView) ||
                this.signal.aborted
            )
                return
            const survivingDraft = currentMessages.at(-1)
            if (
                !wasStoppedByUser &&
                survivingDraft &&
                survivingDraft.llmMessage == null &&
                isEmptyJsonDoc(survivingDraft.content)
            ) {
                currentMessages[currentMessages.length - 1] = {
                    ...survivingDraft,
                    content: request.editorContentJson,
                }
                this.deps.globalLogic
                    .getEditor(
                        this.getEditorCacheId(survivingDraft.id.toString()),
                    )
                    ?.setContent(request.editorContentJson)
            }

            if (!isMemexCreditError && !wasStoppedByUser) {
                const message = isUserOpenRouterCreditError(rawErrorText)
                    ? rawErrorText
                    : `AI chat error: ${rawErrorText}`
                emitErrorToContentScript({
                    logger: this.deps.services.logger,
                    events: this.currentInputs.events,
                    message: message,
                })
            }

            const activityCompletedAtMs = Date.now()
            // A send that failed before its run started leaves the status at
            // 'starting', which keeps the activity row "Working"; end it as
            // handleSendMessageError does.
            const failedAgentChat =
                this.state.connectionStatus === 'starting' &&
                this.state.run == null
                    ? {
                          ...getAgentChatState(this.state),
                          connectionStatus: 'error' as const,
                      }
                    : getAgentChatState(this.state)
            const completedAgentChat = this.completeAgentActivity(
                failedAgentChat,
                activityCompletedAtMs,
            )
            this.syncAgentActivityClock(completedAgentChat, false)
            this.setState({
                messages: currentMessages,
                isStreaming: false,
                loadState: wasStoppedByUser ? 'success' : 'error',
                streamingMarkdown: null,
                streamingReasoning: null,
                // Partial reasoning stays with a kept partial reply.
                ...(partialAssistantContent &&
                trailingDraftMessage &&
                streamedReasoning.trim()
                    ? {
                          reasoningByMessageId: {
                              ...this.state.reasoningByMessageId,
                              [streamingMessage.id.toString()]:
                                  streamedReasoning,
                          },
                      }
                    : {}),
                streamingStage: null,
                ...getAgentChatState(completedAgentChat),
                agentActivityNowMs: activityCompletedAtMs,
                editModes: initializeEditModes(currentMessages),
                isSearchOpen: initializeSearchStates(currentMessages),
                isTagPickerOpen: initializeTagPickerStates(currentMessages),
                isCopyMenuOpen: initializeCopyMenuStates(currentMessages),
            })
            if (
                !wasStoppedByUser &&
                errorCode === AUTHENTICATION_REQUIRED_ERROR_CODE
            ) {
                void this.refreshProviderConnectionsAfterAuthFailure()
            }
        } finally {
            this.disposeSession(session)
        }
        if (
            readStreamTermination(session) !== 'view-release' &&
            session.requestId === this.latestStreamRequestId &&
            !this.signal.aborted &&
            session.ownerViewSignal === this.signal &&
            !this.state.isStreaming
        ) {
            await this.sendNextQueuedFollowUpMessage().catch((error) =>
                this.handleSendMessageError(
                    error,
                    'Queued AI chat follow-up failed to send',
                ),
            )
        }
    }

    /**
     * Normalizes streaming tokens into a plain text chunk.
     * Supports:
     * - string
     * - { type: 'content', content: string }
     */
    private normalizeStreamChunk(token: AIChatStreamEvent | string): string {
        if (token == null) return ''
        if (typeof token === 'string') return token
        if (token.type !== 'content') return ''
        return token.content
    }

    private resolveContentUrl(contentId: string): string | null {
        const entity = this.resolveContentEntityByAnyId(contentId)
        if (!entity) {
            return null
        }

        return (
            getReferencedContentEntityUrl(
                entity,
                this.deps.services.runtimeConfig,
                {
                    userId: this.getLiveGlobalState().user?.id,
                    getParentEntity: (id) =>
                        this.resolveContentEntityByAnyId(id),
                    getRelatedContentIds: (id) =>
                        getContentEntityReferenceIds(
                            this.getLiveGlobalState()
                                .referencesByContentEntityId[id]
                                ?.contentEntityIds,
                        ),
                },
            ) ?? null
        )
    }

    async copyMessage(messageId: number, format: EditorCopyFormat) {
        const message = this.state.messages.find((m) => m.id === messageId)
        if (!message) {
            return
        }

        await copyEditorContent({
            content: this.getMessageContentForCopy(message),
            format,
            resolveReference: (attrs) => this.resolveReference(attrs),
            clipboardService: this.deps.services.clipboard,
        })
    }

    private getMessageContentForCopy(
        message: ChatMessageEntity,
    ): string | JSONContent {
        // An answer is shown from its Markdown source, so it is copied from it.
        if (message.llmMessage?.role === 'assistant') {
            return getMessageMarkdown(message)
        }
        const liveEditor = this.deps.globalLogic.getEditor?.(
            this.getEditorCacheId(message.id.toString()),
        )
        const liveContent = liveEditor?.getEditorJSONState()
        if (liveContent != null && !isEmptyJsonDoc(liveContent)) {
            return liveContent
        }

        return message.content
    }

    private resolveReference(attrs: {
        tagId?: string | null
        tag_id?: string | null
        contentId?: string | null
        content_id?: string | null
        label?: string | null
    }): { label: string; url: string; markdownLabel: string } {
        const tagId = attrs.tagId ?? attrs.tag_id ?? null
        const contentId = attrs.contentId ?? attrs.content_id ?? null
        const originalLabel = attrs.label ?? ''
        let label = originalLabel || ''
        let markdownLabel = label
        const bracketedCounterMatch = label.match(/^\[(\d+)\]$/)
        if (bracketedCounterMatch != null) {
            markdownLabel = bracketedCounterMatch[1]
        }
        let url = ''

        if (tagId) {
            label = `#${
                this.deps.globalLogic.plugins.tags.state.tagEntities[tagId]
                    ?.name || tagId
            }`
            markdownLabel = label
        } else {
            if (contentId) {
                const refCounter = this.getReferenceCounterForAnyId(contentId)
                if (refCounter != null) {
                    label = `[${refCounter}]`
                    markdownLabel = String(refCounter)
                    url = this.resolveContentUrl(contentId) || ''
                } else if (bracketedCounterMatch != null) {
                    url = this.resolveContentUrl(contentId) || ''
                }
            }
        }
        return { label, url, markdownLabel }
    }

    private parseAndProcessHtml(
        content: string,
        processor: (
            doc: Document,
            el: Element,
            reference: { label: string; url: string; markdownLabel: string },
        ) => void,
    ): Document {
        const parser = new DOMParser()
        const doc = parser.parseFromString(content, 'text/html')
        const mentionElements = doc.querySelectorAll('.memex-reference')
        for (const el of Array.from(mentionElements)) {
            processor(
                doc,
                el,
                this.resolveReference({
                    tagId:
                        el.getAttribute('tagid') ??
                        el.getAttribute('data-tag-id'),
                    contentId:
                        el.getAttribute('contentid') ??
                        el.getAttribute('data-content-id'),
                    label: el.textContent,
                }),
            )
        }
        return doc
    }

    private traverseJSONContent(
        content: JSONContent,
        handlers: {
            text: (text: string) => void
            reference: (reference: {
                label: string
                url: string
                markdownLabel: string
            }) => void
            paragraph: (content: () => void, isInsideList: boolean) => void
            list: (items: { content: () => void }[], isOrdered: boolean) => void
            heading: (level: number, content: () => void) => void
            other: (
                node: JSONContent,
                traverse: (n: JSONContent) => void,
            ) => void
        },
    ) {
        const traverse = (node: JSONContent, isInsideList = false) => {
            if (node.type === 'text') {
                handlers.text(node.text || '')
            } else if (
                node.type === 'mention' ||
                node.type === 'memex-reference' ||
                node.type === 'memex-inline-reference' ||
                node.type === 'memex-block-reference'
            ) {
                handlers.reference(this.resolveReference(node.attrs || {}))
            } else if (node.type === 'paragraph') {
                handlers.paragraph(() => {
                    if (node.content) {
                        node.content.forEach((c) => traverse(c, isInsideList))
                    }
                }, isInsideList)
            } else if (
                node.type === 'bulletList' ||
                node.type === 'orderedList'
            ) {
                const isOrdered = node.type === 'orderedList'
                if (node.content) {
                    const items = node.content.map((item) => ({
                        content: () => {
                            if (item.content) {
                                item.content.forEach((c) => traverse(c, true))
                            }
                        },
                    }))
                    handlers.list(items, isOrdered)
                }
            } else if (node.type === 'heading') {
                const level = node.attrs?.level || 1
                handlers.heading(level, () => {
                    if (node.content) {
                        node.content.forEach((c) => traverse(c, false))
                    }
                })
            } else {
                handlers.other(node, (n) => traverse(n, isInsideList))
            }
        }
        content.content?.forEach((c) => traverse(c, false))
    }

    private formatMessageToMarkdown(message: ChatMessageEntity): string {
        const content = this.getMessageContentForCopy(message)
        let markdown = ''

        if (typeof content === 'string') {
            const doc = this.parseAndProcessHtml(
                content,
                (_doc, el, reference) => {
                    el.textContent = reference.url
                        ? `[${reference.markdownLabel}](${reference.url})`
                        : reference.label
                },
            )

            const walk = (node: Node) => {
                if (node.nodeType === Node.TEXT_NODE) {
                    markdown += node.textContent
                } else if (node.nodeType === Node.ELEMENT_NODE) {
                    const el = node as HTMLElement
                    const name = el.nodeName
                    if (name === 'P') {
                        Array.from(el.childNodes).forEach(walk)
                        markdown += '\n\n'
                    } else if (name === 'BR') {
                        markdown += '\n'
                    } else if (name === 'UL' || name === 'OL') {
                        const isOrdered = name === 'OL'
                        Array.from(el.querySelectorAll(':scope > li')).forEach(
                            (li, i) => {
                                markdown += isOrdered ? `${i + 1}. ` : '* '
                                Array.from(li.childNodes).forEach(walk)
                                if (!markdown.endsWith('\n')) {
                                    markdown += '\n'
                                }
                            },
                        )
                        markdown += '\n'
                    } else if (name.startsWith('H') && name.length === 2) {
                        const level = parseInt(name[1])
                        markdown += '#'.repeat(level) + ' '
                        Array.from(el.childNodes).forEach(walk)
                        markdown += '\n\n'
                    } else {
                        Array.from(el.childNodes).forEach(walk)
                    }
                }
            }
            Array.from(doc.body.childNodes).forEach(walk)
        } else {
            this.traverseJSONContent(content, {
                text: (text) => {
                    markdown += text
                },
                reference: ({ label, url, markdownLabel }) => {
                    markdown += url ? `[${markdownLabel}](${url})` : label
                },
                paragraph: (traverse, isInsideList) => {
                    traverse()
                    markdown += isInsideList ? '\n' : '\n\n'
                },
                list: (items, isOrdered) => {
                    items.forEach((item, index) => {
                        markdown += isOrdered ? `${index + 1}. ` : '* '
                        item.content()
                        if (!markdown.endsWith('\n')) {
                            markdown += '\n'
                        }
                    })
                    markdown += '\n'
                },
                heading: (level, traverse) => {
                    markdown += `${'#'.repeat(level)} `
                    traverse()
                    markdown += '\n\n'
                },
                other: (node, traverse) => {
                    if (node.content) {
                        node.content.forEach(traverse)
                    }
                },
            })
        }

        return markdown.trim().replace(/\n{3,}/g, '\n\n')
    }

    private formatMessageToHtml(
        message: ChatMessageEntity,
        options?: { linkBracketedReferenceNumberOnly?: boolean },
    ): string {
        const content = this.getMessageContentForCopy(message)
        let html = ''

        if (typeof content === 'string') {
            const doc = this.parseAndProcessHtml(
                content,
                (doc, el, reference) => {
                    if (
                        reference.url &&
                        options?.linkBracketedReferenceNumberOnly &&
                        /^\[\d+\]$/.test(reference.label)
                    ) {
                        const fragment = doc.createDocumentFragment()
                        fragment.appendChild(doc.createTextNode('['))
                        const a = doc.createElement('a')
                        a.href = reference.url
                        a.textContent = reference.markdownLabel
                        fragment.appendChild(a)
                        fragment.appendChild(doc.createTextNode(']'))
                        el.parentNode?.replaceChild(fragment, el)
                    } else if (reference.url) {
                        const a = doc.createElement('a')
                        a.href = reference.url
                        a.textContent = reference.label
                        el.parentNode?.replaceChild(a, el)
                    } else {
                        el.textContent = reference.label
                    }
                },
            )
            html = doc.body.innerHTML
        } else {
            this.traverseJSONContent(content, {
                text: (text) => {
                    html += escapeHtml(text)
                },
                reference: ({ label, url, markdownLabel }) => {
                    if (
                        url &&
                        options?.linkBracketedReferenceNumberOnly &&
                        /^\[\d+\]$/.test(label)
                    ) {
                        html += `[<a target="_blank" href="${url}">${escapeHtml(
                            markdownLabel,
                        )}</a>]`
                    } else if (url) {
                        html += `<a target="_blank" href="${url}">${escapeHtml(
                            label,
                        )}</a>`
                    } else {
                        html += escapeHtml(label)
                    }
                },
                paragraph: (traverse) => {
                    html += '<p>'
                    traverse()
                    html += '</p>'
                },
                list: (items, isOrdered) => {
                    const tag = isOrdered ? 'ol' : 'ul'
                    html += `<${tag}>`
                    items.forEach((item) => {
                        html += '<li>'
                        item.content()
                        html += '</li>'
                    })
                    html += `</${tag}>`
                },
                heading: (level, traverse) => {
                    html += `<h${level}>`
                    traverse()
                    html += `</h${level}>`
                },
                other: (node, traverse) => {
                    if (node.content) {
                        node.content.forEach(traverse)
                    }
                },
            })
        }

        return html
    }

    get externalReferenceCounters(): Record<string, number> {
        return getExternalReferenceCounters({
            referenceMap: this.state.referenceMap,
            contentEntities: this.getLiveGlobalState().contentEntities,
        })
    }

    addContext() {}
}

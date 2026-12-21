import type { JSONContent } from '@tiptap/react'
import type { EditorConfirmEditOptions } from '@/features/dashboard/types'
import type { ExternalReferenceSearchRequest } from '@/features/editor/types'
import type {
    AIChatModelSpeed,
    AIChatSelectedModel,
    OpenRouterApiKeyStatus,
} from '@app/common/features/ai-chat/types'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { AIThinkingLevel } from '@app/common/features/prompt-templates/storage/types'
import type { AIChatLogic, AIChatState } from './ai-chat-logic'
import type { AIChatModelPickerProvider } from './model-selection'

export interface AIChatInputProps {
    logic: AIChatLogic
    debugAskAIEnabled?: boolean
    editorId: string
    selectedModelValue: string
    onSelectedModelChange: (value: string) => void
    selectedThinkingLevel: AIThinkingLevel
    onSelectedThinkingLevelChange: (value: AIThinkingLevel) => void
    selectedModels: AIChatSelectedModel[]
    /** The model picker's rail and each provider's models. */
    modelPickerProviders?: AIChatModelPickerProvider[]
    modelPickerModels?: Record<string, AIChatSelectedModel[]>
    /** Favourite model values; Alt+1 to Alt+9 pick the first nine. */
    favoriteModelIds?: string[]
    onToggleFavoriteModel?: (value: string) => void
    /** Alt+1 to Alt+9 in the composer; true when it picked a favourite. */
    onSelectFavoriteModel?: (index: number) => boolean
    selectedSpeed?: AIChatModelSpeed
    onSelectedSpeedChange?: (value: AIChatModelSpeed) => void
    /** The provider's own web search in replies; the globe toggles it. */
    includeWebResults?: boolean
    onIncludeWebResultsToggle?: () => void
    onReconnectProvider?: (providerId: string) => void
    /** A failed model, favourite or speed change, shown at the picker. */
    modelPreferenceError?: string | null
    selectedModelIds: string[]
    hasOpenRouterKey: boolean
    canUseCustomModels?: boolean
    providerNativeModelSelector?: boolean
    modelSelectionEnabled?: boolean
    // Send waits until the provider's model has loaded.
    isModelLoading?: boolean
    onRequestModelSelectionUpgrade?: () => void
    onRequestModelAccessSetup?: () => void
    isModelPickerOpen: boolean
    onModelSelectorOpen?: () => void
    onRefreshModels?: (railId: string) => void | Promise<void>
    isRefreshingModels?: boolean
    onModelPickerToggle: (isOpen: boolean) => void
    openRouterKeyDraft: string
    openRouterKeyStatus?: OpenRouterApiKeyStatus | null
    isSavingOpenRouterKey?: boolean
    /** Why the last OpenRouter key save failed, shown at the key field. */
    openRouterKeySaveError?: string | null
    openRouterKeyMutationResult?: 'saved' | 'removed' | null
    openRouterKeyOptimisticStatus?: OpenRouterApiKeyStatus | null
    onOpenRouterKeyDraftChange: (value: string) => void
    onSaveOpenRouterKey: () => void
    onRemoveOpenRouterKey?: () => void
    availableModelsLoadState: TaskState
    availableModelsError: string | null
    onConfirm: (options?: EditorConfirmEditOptions) => void
    onCancel: () => void
    onStop?: () => void
    isRunning?: boolean
    queuedFollowUpMessages?: AIChatState['queuedFollowUpMessages']
    onSteerQueuedFollowUpMessage?: (messageId: string) => void
    steeringQueuedFollowUpId?: string | null
    /** The queued follow-up this composer is editing ("Update queued message"). */
    editingQueuedFollowUpId?: string | null
    /** A reply streams, so sending this draft steers or queues it. */
    sendsDuringRun?: boolean
    /** The running reply can take a message mid-reply (steer). */
    runCanSteer?: boolean
    /** The alternate send while a reply streams (Mod+Enter, Mod-click). */
    onAlternateSend?: () => void
    /** Alt+ArrowUp: edit the last queued message; false leaves the key. */
    onEditLatestQueuedFollowUpMessage?: () => boolean
    placeholder?: string
    minHeight?: string
    mobileMinHeight?: string
    editable?: boolean
    onFocus?: () => void
    onReadOnlyActivation?: () => void
    onContentRendered?: () => void
    onInitialDisplayReady?: () => void
    focusWhenReady?: boolean
    submitLabel?: string
    content?: JSONContent
    onContentChanged?: (content: JSONContent) => void
    onDraftContentChanged?: (content: JSONContent) => void
    editMode?: 'edit' | 'view'
    externalReferenceCounters?: Record<string, number>
    isSearchOpen?: boolean
    onSearchToggle?: (isOpen: boolean) => void
    onSearchSelect?: (entity: ContentEntity) => Promise<void> | void
    isTagPickerOpen?: boolean
    onTagPickerToggle?: (isOpen: boolean) => void
    onTagSelect?: (tag: TagEntity) => Promise<void> | void
    isUnifiedSurface?: boolean
    isActiveDraft?: boolean
    onShareThread?: () => void
    isTopLevelUnifiedDraft?: boolean
    isUnifiedPrimaryComposer?: boolean
    hidePrimaryAction?: boolean
    hideMentionAction?: boolean
    hideModelSelector?: boolean
    hideFooterActions?: boolean
    disableVoiceInput?: boolean
    showBeforeInitialDisplayReady?: boolean
    showModelSelectorWhenFooterHidden?: boolean
    showAnonymousSignupGate?: boolean
    onReferenceSearchStateChange?: (
        request: ExternalReferenceSearchRequest | null,
    ) => void
    onMainContentScrolledChange?: (isScrolled: boolean) => void
    readOnly?: boolean
}

import type { TaskState } from '@app/common/features/core/logic/logic'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { SearchLogic, SearchResultEntity } from '../search-container/logic'
import {
    type ResultTemplateContentType,
    type ResultTemplateSettings,
} from '@app/common/features/result-templates/types'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import type { ClipboardServiceInterface } from '@/services/clipboard'
import type { ChatGptComposerRemoteInterface } from '@/features/chatgpt-composer/types'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'

export type ResultCardActions = Partial<
    Pick<
        SearchLogic,
        | 'addSearchResultToAi'
        | 'addTagFilterAndOpenSidebar'
        | 'annotateResult'
        | 'dismissPendingSearchEntry'
        | 'openResult'
        | 'removeFailedUrlInboxEntry'
        | 'removeTag'
        | 'retryFailedUrlInboxEntry'
        | 'saveAnnotationToLibrary'
        | 'saveUnsavedResult'
        | 'selectRange'
        | 'setNotePrivate'
        | 'showNotes'
        | 'toggleSelection'
    >
>

export type ResultCardViewMode = 'list' | 'grid'

export interface ResultCardLogicState {
    loadedContentEntitiesById: Record<string, ContentEntity>
    isCardExpanded: boolean
    canExpandQuotedTweet: boolean
    shouldExpandQuotedTweet: boolean
    isActionMenuOpen: boolean
    /** The action menu's root has mounted on the trigger's first hover or focus. It stays. */
    isActionMenuArmed: boolean
    isTemplateEditorOpen: boolean
    actionMenuTriggerElement: HTMLElement | null
    isTagPickerOpen: boolean
    isMobileActionSheetOpen: boolean
    mobileSheetDragOffset: number
    isSuppressingUnderlyingClick: boolean
    hoveringTagId: string | null
    tagPickerAnchor: 'button' | 'footer'
    resolvedTagPickerTarget: HTMLElement | null
    tagPickerSurfaceElement: HTMLElement | null
    resolvedTagPickerPlacement: 'left-start' | 'bottom-start'
    isShrinkMeasurementPending: boolean
    isShrinkable: boolean
    shrunkTextHeight: number | null
    naturalCardHeight: number | null
    animatedCardHeight: number | null
    isCardHeightAnimating: boolean
    hasCopyFeedback: boolean
    copyState: TaskState
    copyError: string | null
    canAddToChatGpt: boolean
    addToChatGptState: TaskState
    addToChatGptError: string | null
    addToAiChatState: TaskState
    addToAiChatError: string | null
    saveUnsavedResultState: TaskState
    saveUnsavedResultError: string | null
    shareState: TaskState
    shareError: string | null
    mobileCopyState: TaskState
    mobileCopyError: string | null
}

export interface ResultCardLogicDependencies {
    entity: SearchResultEntity
    media?: unknown
    rawContentEntitiesById?: Record<string, ContentEntity>
    addContentEntitiesToCache?: (entities: ContentEntity[]) => void
    clipboardService?: ClipboardServiceInterface
    runtimeConfig?: ImageUrlRuntimeConfig
    chatgptComposer?: ChatGptComposerRemoteInterface
    showComposerError?: (message: string) => void
    disableExpandControls?: boolean
    gateQuotedTweetExpansion?: boolean
    forceExpanded?: boolean
    resultActions?: ResultCardActions
    index?: number
    selectionActionContentId?: string
    effectiveDisableActions?: boolean
    isSelected?: boolean
    usesTouchOverlays?: boolean
    errorHandling?: ErrorHandlingBackgroundRemoteInterface
    flushSync?: (callback: () => void) => void
    /** The shrink state that the data and the card width decide before the first render; null when the card measures its DOM. */
    precalculatedShrinkable?: boolean | null
    /** Read by the constructor only: what the first render can know of the shrink measurement. */
    initialShrinkMeasurement?: {
        shrinkMode: string
        measurementKey: string
        hasNestedMediaExpansion: boolean
    }
}

export type ResultCardSettingsLogic =
    ExtUIContextType['globalLogic']['plugins']['settings']

export type ResultCardShrinkMeasurementParams = {
    resolvedShrinkMode: string
    fixedCollapsedHeight: number | undefined
    hasNestedMediaExpansion: boolean
    shrinkMeasurementKey: string
    hasAnnotationPreviewShrinkMetadata: boolean
    hasAnnotationReferencePreview: boolean
    hasAnnotationHighlightNotePreview: boolean
    hasMedia: boolean
}

export type ResultCardCopyActionContext = {
    services: ExtUIContextType['services'] | undefined
    bgModules: ExtUIContextType['bgModules'] | undefined
    globalLogic: ExtUIContextType['globalLogic'] | undefined
    contentEntitiesById: Record<string, ContentEntity>
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
    tagEntitiesById: Record<string, TagEntity>
    currentUserId: string | undefined
    notesReferenceCacheKey: string
    isObsidianHostedSurface: boolean
    resultTemplateSettings: ResultTemplateSettings
    resultTemplateContentType: ResultTemplateContentType | null
    addContentEntitiesToCache: ((entities: ContentEntity[]) => void) | undefined
    getCopyText: (() => Promise<string | null>) | undefined
    onCopy: (() => Promise<boolean>) | undefined
}

export function getQuotedTweetExpansionState(params: {
    gateQuotedTweetExpansion?: boolean
    forceExpanded?: boolean
    isCardExpanded: boolean
}): {
    canExpandQuotedTweet: boolean
    shouldExpandQuotedTweet: boolean
} {
    if (!params.gateQuotedTweetExpansion) {
        return {
            canExpandQuotedTweet: true,
            shouldExpandQuotedTweet: false,
        }
    }
    const expanded = Boolean(params.forceExpanded || params.isCardExpanded)
    return {
        canExpandQuotedTweet: expanded,
        shouldExpandQuotedTweet: expanded,
    }
}

export function applyQuotedTweetExpansionState(
    previousState: ResultCardLogicState,
    updates: Partial<ResultCardLogicState>,
    inputs: Pick<
        ResultCardLogicDependencies,
        'gateQuotedTweetExpansion' | 'forceExpanded'
    >,
): Partial<ResultCardLogicState> {
    const expansion = getQuotedTweetExpansionState({
        gateQuotedTweetExpansion: inputs.gateQuotedTweetExpansion,
        forceExpanded: inputs.forceExpanded,
        isCardExpanded: updates.isCardExpanded ?? previousState.isCardExpanded,
    })
    if (
        expansion.canExpandQuotedTweet === previousState.canExpandQuotedTweet &&
        expansion.shouldExpandQuotedTweet ===
            previousState.shouldExpandQuotedTweet
    ) {
        return updates
    }
    return { ...updates, ...expansion }
}

export function createResultCardInitialState(): ResultCardLogicState {
    return {
        loadedContentEntitiesById: {},
        isCardExpanded: false,
        canExpandQuotedTweet: true,
        shouldExpandQuotedTweet: false,
        isActionMenuOpen: false,
        isActionMenuArmed: false,
        isTemplateEditorOpen: false,
        actionMenuTriggerElement: null,
        isTagPickerOpen: false,
        isMobileActionSheetOpen: false,
        mobileSheetDragOffset: 0,
        isSuppressingUnderlyingClick: false,
        hoveringTagId: null,
        tagPickerAnchor: 'button',
        resolvedTagPickerTarget: null,
        tagPickerSurfaceElement: null,
        resolvedTagPickerPlacement: 'left-start',
        isShrinkMeasurementPending: true,
        isShrinkable: false,
        shrunkTextHeight: null,
        naturalCardHeight: null,
        animatedCardHeight: null,
        isCardHeightAnimating: false,
        hasCopyFeedback: false,
        copyState: 'pristine',
        copyError: null,
        canAddToChatGpt: false,
        addToChatGptState: 'pristine',
        addToChatGptError: null,
        addToAiChatState: 'pristine',
        addToAiChatError: null,
        saveUnsavedResultState: 'pristine',
        saveUnsavedResultError: null,
        shareState: 'pristine',
        shareError: null,
        mobileCopyState: 'pristine',
        mobileCopyError: null,
    }
}

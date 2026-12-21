import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import {
    TimelineMessageRow,
    TimelineMessageContent,
} from './timeline/message-row'
import { getMessageMarkdown } from './timeline/message-text'
import { ActivityShimmerOverlay } from './timeline/activity-shimmer'
import {
    loadThreadTimeline,
    preloadThreadTimeline,
} from './timeline/thread-timeline-loader'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import { MessagePanel } from '@/features/core/ui/components/message-panel'
import { shouldIncludeBottomSystemSafeArea } from '@/features/ui-environment/device-info'
import {
    Suspense,
    forwardRef,
    useEffect,
    useLayoutEffect,
    type CSSProperties,
    type ComponentProps,
    type FC,
} from 'react'
import { useOverlay } from '@/features/core/ui/components/overlay'
import {
    Accordion,
    AccordionItem,
    AccordionPanel,
    AccordionTrigger,
} from '@/features/core/ui/coss/accordion'
import {
    Alert,
    AlertAction,
    AlertDescription,
    AlertTitle,
} from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { Empty } from '@/features/core/ui/coss/empty'
import { Input } from '@/features/core/ui/coss/input'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Toolbar } from '@/features/core/ui/coss/toolbar'

import { cn } from '@/features/core/ui/coss/lib/utils'

import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import { InlineErrorBox as ConsolidatedInlineErrorBox } from '@/features/ui-components/inline-error-box'

import { createPortal } from 'react-dom'
import { MOBILE_GLASS_TOP_ICON_CLASS } from '@/features/core/ui/mobile-glass'
import { GlassButton } from '@/features/core/ui/project-registry/overlay-button/glass'

import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { MemexEditor, MemexEditorRef } from '@/features/editor/ui'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    AIChatLogic,
    getAgentChatState,
    type AIChatState,
} from './ai-chat-logic'
import type { AgentChatViewProps } from './agent-chat-view-props'
import { AIChatReferenceCountersLogic } from './ai-chat-reference-counters-logic'
import {
    AIChatComposerLogic,
    type AIChatComposerInputs,
} from './ai-chat-composer-logic'
import {
    AI_CHAT_THREAD_SKELETON_BLOCKS,
    hasNonWhitespaceText,
    shouldSuppressErrorBodyMarkdown,
} from './message-display'
import type { AIChatInputProps } from './ai-chat-input-props'
import {
    AIChatModelPickerOverlay,
    AIChatModelSelectorDropdown,
    getAIModelProviderIcon,
    isThemeAwareAIModelProviderIcon,
} from './model-controls'

import { PromptTemplates } from '../../prompt-templates/ui'

import { JSONContent } from '@tiptap/react'

import { UnifiedComposer } from '@/features/shared-composer/ui/composer'
import { CHAT_TYPOGRAPHY_STYLE } from '@/features/shared-composer/ui/composer-surface'
import { useUIContext } from '@/ui-scripts/context-provider'
import {
    DEFAULT_AI_CHAT_MODEL,
    DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
} from '@app/common/features/ai-chat/constants'
import type { AIChatSelectedModel } from '@app/common/features/ai-chat/types'
import { formatAIChatModelNameWithoutProviderPrefix } from '../utils/model-provider-display'
import { extractReferencesFromTiptapJSON } from '@app/common/features/annotations/util/construct-annotation-storage-object'
import { ContentEntity } from '@app/common/features/page-interactions/types'

import { getMemexUrl } from '@/utils/memex-url-utils'

import { ContextSidebarShell } from '@/features/context-sidebar/ui'
import { ResolvedImage } from '@/features/image-support/ui/resolved-image'
import { ReferenceActionTooltip } from '@/features/shared-composer/ui/reference-action-tooltip'
type ContextSidebarMode = NonNullable<
    ComponentProps<typeof ContextSidebarShell>['mode']
>

import { EditorCopyButton } from '@/features/editor-copy/ui'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import type { AgentRunApproval } from '@app/common/features/agent-runs/types'
import type { IconKeys } from '@/features/icons/types'
import type {
    AgentChatState,
    AgentChatTimelineItem,
} from '../utils/agent-chat-state'
import { isAskAIGlobalDebugOverrideEnabled } from './debug'

import { EditorVoiceInputTrigger } from '@/features/voice-input/ui/editor-voice-input'
import { AIChatComposerVoiceFooter } from './composer-voice-footer'
import { QueuedFollowUps } from './queued-follow-ups'
import { SteeredMessagesList } from './steered-messages-list'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    AIChatHistorySidebar,
    AIChatHistorySidebarContent,
    type AIChatHistorySidebarContentProps,
} from './ai-chat-history-sidebar'
export { AIChatHistorySidebarContent, type AIChatHistorySidebarContentProps }
import {
    ArrowUpIcon,
    AtSignIcon,
    GlobeIcon,
    BrainIcon,
    CheckIcon,
    ChevronDownIcon,
    CircleAlertIcon,
    ClockIcon,
    CornerUpRightIcon,
    FilePlus2Icon,
    HashIcon,
    ListPlusIcon,
    PencilIcon,
    PlusIcon,
    Share2Icon,
    LibraryIcon,
    SquareIcon,
    Trash2Icon,
    XIcon,
} from '@/features/icons'

// Only a running thread, an unconfigured provider or an open share menu
// renders these, so the empty composer does not load their code.
const ThreadTimeline = lazySurface(loadThreadTimeline)
const ProviderConnectionGate = lazySurface(() =>
    import('./provider-connection-gate').then(
        (module) => module.ProviderConnectionGate,
    ),
)
const ProviderConnectionOverlay = lazySurface(() =>
    import('./provider-connection-gate').then(
        (module) => module.ProviderConnectionOverlay,
    ),
)
const ChatThreadShareDropdownContent = lazySurface(() =>
    import('@/features/sharing/ui/chat-thread-share-modal').then(
        (module) => module.ChatThreadShareDropdownContent,
    ),
)

const MODEL_SELECTOR_ADD_MODELS_VALUE = '__add_models__'

const AI_CHAT_HISTORY_FULLSCREEN_MAX_WIDTH_PX = 560
const EMPTY_MOBILE_DASHBOARD_COMPOSER_MIN_HEIGHT = '160px'

type InlineReferenceSearchComponentModule = {
    default: (typeof import('@/features/search/ui/search-container'))['SearchComponent']
}

type InlineTagPickerComponentModule = {
    default: (typeof import('@/features/tag-picker/ui'))['TagPicker']
}

let inlineReferenceSearchComponentPromise: Promise<InlineReferenceSearchComponentModule> | null =
    null
let inlineTagPickerComponentPromise: Promise<InlineTagPickerComponentModule> | null =
    null

const loadInlineReferenceSearchComponent =
    (): Promise<InlineReferenceSearchComponentModule> => {
        inlineReferenceSearchComponentPromise ??=
            import('@/features/search/ui/search-container').then((module) => ({
                default: module.SearchComponent,
            }))

        return inlineReferenceSearchComponentPromise
    }

const loadInlineTagPickerComponent =
    (): Promise<InlineTagPickerComponentModule> => {
        inlineTagPickerComponentPromise ??=
            import('@/features/tag-picker/ui').then((module) => ({
                default: module.TagPicker,
            }))

        return inlineTagPickerComponentPromise
    }

const InlineReferenceSearchComponent = lazySurface(
    async () => (await loadInlineReferenceSearchComponent()).default,
)
const InlineTagPickerComponent = lazySurface(
    async () => (await loadInlineTagPickerComponent()).default,
)

export const AIChatInput = forwardRef<MemexEditorRef, AIChatInputProps>(
    (props, ref) => {
        const context = useUIContext()
        const globalState = useLogicState(context.globalLogic)
        const isMobile = globalState.isMobile
        const deviceInfo = globalState.deviceInfo
        const { logic: chatLogic, ...composerProps } = props
        const chatState = useLogicState(chatLogic)
        const composerUi = chatLogic.getComposerUiState(
            props.editorId,
            chatState,
        )
        const { logic: composerLogic, state: composerState } = useLogic({
            LogicClass: AIChatComposerLogic,
            deps: {
                errorHandling: context.bgModules.errorHandling,
                composerEvents: chatLogic.events,
            },
            inputs: {
                composer: composerProps,
                isOpenRouterKeyManagerOpen:
                    composerUi.isOpenRouterKeyManagerOpen,
                updateComposer: (composer) =>
                    chatLogic.updateComposer(composer),
                confirmComposer: (editorId) =>
                    chatLogic.onComposerConfirm(editorId),
                closeModelDropdown: (editorId) =>
                    chatLogic.setComposerModelDropdownOpen(editorId, false),
                activateComposer: (editorId) =>
                    chatLogic.onComposerActivation(editorId),
                changeComposerContent: (editorId, content) =>
                    chatLogic.onComposerContentChanged(editorId, content),
            } satisfies AIChatComposerInputs,
        })
        const composerVoiceInputLogic = props.logic.getComposerVoiceInputLogic(
            props.editorId,
            props,
        )
        const voiceInput = useLogicState(composerVoiceInputLogic)
        const voiceInputLogic = props.disableVoiceInput
            ? undefined
            : composerVoiceInputLogic
        const isInstantExecuteFlow =
            props.logic.hasPendingInstantExecuteCommand(
                props.editorId,
                chatState,
            ) || composerUi.instantExecute.confirmed
        // A sent message is past the instant-execute bootstrap; its composer
        // never reports isRunning once the follow-up draft exists, so
        // `completed` cannot be relied on to restore the footer there.
        const hideComposerFooterForInstantExecute =
            isInstantExecuteFlow &&
            !composerUi.instantExecute.completed &&
            props.isActiveDraft !== false

        const showActionBar =
            props.editMode === 'edit' && props.hideFooterActions !== true
        const showComposerFooterActions =
            showActionBar && !hideComposerFooterForInstantExecute
        const showComposerModelSelector =
            (showActionBar ||
                props.showModelSelectorWhenFooterHidden === true) &&
            !hideComposerFooterForInstantExecute &&
            props.hideModelSelector !== true

        const modelPickerStyle: CSSProperties &
            Record<'--memex-model-picker-bottom-safe-area', string> = {
            '--memex-model-picker-bottom-safe-area':
                shouldIncludeBottomSystemSafeArea(deviceInfo)
                    ? 'env(safe-area-inset-bottom, 0px)'
                    : '0px',
        }
        const canUseCustomModels = props.canUseCustomModels ?? true

        const selectedModelValue = props.selectedModelValue
        const selectedModelOptions = props.selectedModels.map((model) => ({
            label: model.name,
            value: model.id,
        }))
        const modelOptions = props.providerNativeModelSelector
            ? selectedModelOptions
            : [
                  ...selectedModelOptions,
                  {
                      label: 'Add models',
                      value: MODEL_SELECTOR_ADD_MODELS_VALUE,
                  },
              ]
        const selectedModelLabel =
            modelOptions.find(
                (option) => String(option.value) === selectedModelValue,
            )?.label ??
            (props.availableModelsError
                ? 'Models unavailable'
                : 'Loading model...')
        const selectedModel = props.selectedModels.find(
            (model) => model.id === selectedModelValue,
        )
        const selectedModelProviderIcon = selectedModel
            ? getAIModelProviderIcon(selectedModel)
            : undefined
        const selectedModelDisplayLabel =
            formatAIChatModelNameWithoutProviderPrefix(selectedModelLabel)
        const effectiveHasOpenRouterKey =
            props.openRouterKeyMutationResult === 'removed'
                ? false
                : props.openRouterKeyMutationResult === 'saved'
                  ? props.openRouterKeyOptimisticStatus?.valid === true ||
                    props.openRouterKeyStatus?.valid === true
                  : props.hasOpenRouterKey

        const composerMode =
            props.isTopLevelUnifiedDraft || props.isUnifiedPrimaryComposer
                ? 'chat-composer'
                : 'chat-thread-composer'

        const mentionAction = (
            <>
                <LazyTooltip
                    render={<span className="inline-flex" />}
                    side={'top'}
                    content={<ReferenceActionTooltip />}
                >
                    <Button
                        disabled={props.readOnly}
                        onClick={() => composerLogic.openReferenceSearch()}
                        aria-label={'Add reference'}
                        variant="ghost"
                        size="icon-sm"
                    >
                        <AtSignIcon className="shrink-0" />
                    </Button>
                </LazyTooltip>
                {!props.readOnly && props.isSearchOpen && (
                    <Suspense fallback={null}>
                        <InlineReferenceSearchComponent
                            displayContext={'overlay-select'}
                            editorInstanceId={props.editorId}
                            maxExpandedResultCardHeight={'80vh'}
                            onSelect={(entity) => {
                                props.onSearchToggle?.(false)
                                void props.onSearchSelect?.(entity)
                            }}
                            onEscape={() => props.onSearchToggle?.(false)}
                        />
                    </Suspense>
                )}
            </>
        )

        const webResultsAction =
            props.onIncludeWebResultsToggle != null ? (
                <LazyTooltip
                    render={<span className="inline-flex" />}
                    side={'top'}
                    content={
                        props.includeWebResults === false
                            ? 'Include web results: off'
                            : 'Include web results: on'
                    }
                >
                    <Button
                        disabled={props.readOnly}
                        onClick={props.onIncludeWebResultsToggle}
                        aria-label={'Include web results'}
                        aria-pressed={props.includeWebResults !== false}
                        variant="ghost"
                        size="icon-sm"
                    >
                        <GlobeIcon
                            className={cn(
                                'shrink-0',
                                props.includeWebResults === false
                                    ? 'text-muted-foreground'
                                    : 'text-primary',
                            )}
                        />
                    </Button>
                </LazyTooltip>
            ) : undefined

        const tagAction = (
            <>
                <LazyTooltip
                    render={<span className="inline-flex" />}
                    side={'top'}
                    content={
                        'Reference tags to include all content tagged with them'
                    }
                >
                    <Button
                        ref={(element) =>
                            composerLogic.setAddTagButtonElement(element)
                        }
                        disabled={props.readOnly}
                        onClick={() => props.onTagPickerToggle?.(true)}
                        variant="ghost"
                        size="icon-sm"
                    >
                        <HashIcon className="shrink-0" />
                    </Button>
                </LazyTooltip>
                {!props.readOnly && props.isTagPickerOpen && (
                    <Suspense fallback={null}>
                        <InlineTagPickerComponent
                            targetRef={composerState.addTagButtonElement}
                            onSelect={(tag) => {
                                props.onTagPickerToggle?.(false)
                                void props.onTagSelect?.(tag)
                            }}
                            onEscape={() => props.onTagPickerToggle?.(false)}
                            placement={'left-start'}
                            displayContext={'editorFooter'}
                        />
                    </Suspense>
                )}
            </>
        )

        const modelSelectorContent = (
            <>
                {selectedModelProviderIcon ? (
                    <ResolvedImage
                        src={context.services?.icons?.getIconURL?.(
                            selectedModelProviderIcon,
                        )}
                        className={cn(
                            'w-4 h-4 flex-none basis-4 mr-1 object-contain pointer-events-none',
                            isThemeAwareAIModelProviderIcon(
                                selectedModelProviderIcon,
                            ) && 'dark:invert',
                        )}
                        data-theme-aware={
                            isThemeAwareAIModelProviderIcon(
                                selectedModelProviderIcon,
                            )
                                ? 'true'
                                : undefined
                        }
                        alt={''}
                        aria-hidden={'true'}
                    />
                ) : null}
                <span
                    className={
                        'block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap pointer-events-none'
                    }
                >
                    {selectedModelDisplayLabel}
                </span>
            </>
        )

        const modelSelector = (
            <div className={'flex items-center'}>
                <Button
                    aria-pressed={undefined}
                    data-testid={'model-selector-trigger'}
                    aria-haspopup={'dialog'}
                    aria-expanded={composerUi.isModelDropdownOpen}
                    aria-label={selectedModelLabel}
                    disabled={
                        props.readOnly || props.modelSelectionEnabled === false
                    }
                    onClick={() =>
                        props.logic.toggleComposerModelDropdown(props.editorId)
                    }
                    ref={(element) =>
                        composerLogic.setModelSelectorButtonElement(element)
                    }
                    variant="ghost"
                    type={'button'}
                    size="sm"
                    className="min-w-0 max-w-48"
                >
                    {modelSelectorContent}
                    <ChevronDownIcon className="size-3" />
                </Button>
                {!props.readOnly &&
                    props.modelSelectionEnabled !== false &&
                    composerUi.isModelDropdownOpen && (
                        <AIChatModelSelectorDropdown
                            targetRef={composerState.modelSelectorButtonElement}
                            onClose={() =>
                                props.logic.setComposerModelDropdownOpen(
                                    props.editorId,
                                    false,
                                )
                            }
                            providers={props.modelPickerProviders ?? []}
                            modelsByProvider={props.modelPickerModels ?? {}}
                            selectedModelValue={props.selectedModelValue}
                            onSelectedModelChange={props.onSelectedModelChange}
                            favoriteModelIds={props.favoriteModelIds}
                            onToggleFavoriteModel={props.onToggleFavoriteModel}
                            selectedThinkingLevel={props.selectedThinkingLevel}
                            onSelectedThinkingLevelChange={
                                props.onSelectedThinkingLevelChange
                            }
                            selectedSpeed={props.selectedSpeed}
                            onSelectedSpeedChange={props.onSelectedSpeedChange}
                            onRefreshModels={props.onRefreshModels}
                            isRefreshingModels={props.isRefreshingModels}
                            modelLoadError={
                                props.modelPreferenceError ??
                                props.availableModelsError
                            }
                            onReconnectProvider={props.onReconnectProvider}
                            onRequestModelAccessSetup={
                                props.onRequestModelAccessSetup
                            }
                            openRouterKey={{
                                hasKey: effectiveHasOpenRouterKey,
                                draft: props.openRouterKeyDraft,
                                isSaving: props.isSavingOpenRouterKey === true,
                                error:
                                    props.openRouterKeySaveError ??
                                    (props.openRouterKeyMutationResult !==
                                        'removed' &&
                                    props.openRouterKeyStatus?.valid === false
                                        ? (props.openRouterKeyStatus
                                              .errorMessage ??
                                          'Your saved OpenRouter key is invalid.')
                                        : null),
                                onDraftChange: props.onOpenRouterKeyDraftChange,
                                onSave: props.onSaveOpenRouterKey,
                            }}
                            placement={'top-end'}
                            offset={8}
                        />
                    )}
            </div>
        )

        /* Temporarily hidden while keeping share execution paths intact.
        const shareAction =
            (props.isTopLevelUnifiedDraft || props.isUnifiedPrimaryComposer) &&
            props.onShareThread != null ? (
                <ButtonComponent
                    type="tertiary"
                    size="sm"
                    onClick={props.onShareThread}
                    icon="share"
                    iconSize="16px"
                    ariaLabel="Share thread"
                    tooltip="Share thread"
                    tooltipPlacement="top"
                    disabled={props.isRunning === true || props.readOnly}
                />
            ) : null
        */

        // Ported from T3 Code bb18f08c ComposerPrimaryActions.tsx: an empty
        // composer shows Stop while a reply streams. A draft then steers the
        // reply when it can take steering, and queues otherwise; Mod held
        // shows the other action (resolveComposerDispatchMode). Editing a
        // queued message, the button saves it.
        const isEditingQueuedFollowUp = props.editingQueuedFollowUpId != null
        const sendsDuringRun =
            props.sendsDuringRun === true && !isEditingQueuedFollowUp
        const isQueueingSend =
            sendsDuringRun &&
            (props.runCanSteer !== true || composerState.alternateModifierHeld)
        const sendLabel = isEditingQueuedFollowUp
            ? 'Update queued message'
            : isQueueingSend
              ? 'Queue message'
              : sendsDuringRun
                ? 'Steer message'
                : (props.submitLabel ?? 'Send')
        const sendTooltip = props.isModelLoading
            ? 'Waiting for the model to load'
            : isEditingQueuedFollowUp
              ? sendLabel
              : sendsDuringRun
                ? props.runCanSteer === true
                    ? `Click to steer, ${composerState.alternateModifierLabel}-click or ${composerState.alternateShortcutLabel} to queue`
                    : sendLabel
                : 'Enter to send · Shift+Enter for a new line'
        const primaryAction =
            props.hidePrimaryAction ? undefined : props.isRunning ? (
                <LazyTooltip
                    render={
                        <Button
                            onClick={() => composerLogic.stop()}
                            onPointerDown={(event) => event.preventDefault()}
                            aria-label="Stop generating"
                            disabled={composerState.stopPending}
                            variant="destructive"
                            size="icon"
                        />
                    }
                    side={'top'}
                    content={
                        composerState.stopPending ? 'Stopping…' : 'Interrupt'
                    }
                >
                    <SquareIcon className="size-3.5 fill-current" />
                </LazyTooltip>
            ) : (
                <span className={'inline-flex items-center gap-2.5'}>
                    {props.isActiveDraft === false ? (
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={props.onCancel}
                        >
                            Cancel
                        </Button>
                    ) : null}
                    <LazyTooltip
                        render={
                            <Button
                                onClick={(event) => composerLogic.submit(event)}
                                aria-label={sendLabel}
                                disabled={props.isModelLoading === true}
                                variant="default"
                                size="icon"
                            >
                                {isEditingQueuedFollowUp ? (
                                    <CheckIcon />
                                ) : !sendsDuringRun ? (
                                    <ArrowUpIcon />
                                ) : isQueueingSend ? (
                                    <ListPlusIcon />
                                ) : (
                                    <CornerUpRightIcon />
                                )}
                            </Button>
                        }
                        side={'top'}
                        content={sendTooltip}
                    />
                </span>
            )

        const voiceFooter =
            voiceInputLogic && voiceInput.isExpanded ? (
                <AIChatComposerVoiceFooter voiceInputLogic={voiceInputLogic} />
            ) : undefined

        const composer = (
            <div
                className={'contents'}
                onKeyDownCapture={(event) =>
                    composerLogic.handleKeyDownCapture(event)
                }
            >
                <UnifiedComposer
                    appearance="chat"
                    mode={composerMode}
                    editMode={props.editMode}
                    isMobile={isMobile}
                    minHeight={props.minHeight}
                    mobileMinHeight={props.mobileMinHeight}
                    onInactiveBodyMouseDown={() =>
                        props.logic.onInactiveComposerMouseDown(props.editorId)
                    }
                    onActivationMouseDown={() =>
                        props.logic.onComposerActivation(props.editorId)
                    }
                    mentionAction={
                        showComposerFooterActions &&
                        props.hideMentionAction !== true
                            ? mentionAction
                            : undefined
                    }
                    webResultsAction={
                        showComposerFooterActions ? webResultsAction : undefined
                    }
                    modelSelector={
                        showComposerModelSelector ? modelSelector : undefined
                    }
                    primaryAction={
                        showComposerFooterActions ? primaryAction : undefined
                    }
                    voiceAction={
                        showComposerFooterActions && voiceInputLogic ? (
                            <EditorVoiceInputTrigger
                                logic={voiceInput}
                                voiceInputLogic={voiceInputLogic}
                            />
                        ) : undefined
                    }
                    footerOverride={voiceFooter}
                    isInitialDisplayReady={
                        props.showBeforeInitialDisplayReady === true ||
                        composerUi.isInitialEditorDisplayReady
                    }
                >
                    {props.debugAskAIEnabled
                        ? (context.services.logger.debug(
                              '[AskAI][ai-chat-input] render editor',
                              {
                                  editorId: props.editorId,
                                  editMode: props.editMode,
                                  editable: props.editable,
                                  focusWhenReady: props.focusWhenReady,
                                  isRunning: props.isRunning,
                                  isActiveDraft: props.isActiveDraft,
                              },
                          ),
                          null)
                        : null}
                    <MemexEditor
                        editorId={props.editorId}
                        ref={(instance) =>
                            props.logic.setComposerEditorRef(
                                props.editorId,
                                instance,
                                ref,
                            )
                        }
                        focusWhenReady={props.focusWhenReady}
                        onFocus={() => composerLogic.handleFocus()}
                        onConfirm={(options) =>
                            props.logic.onComposerConfirm(
                                props.editorId,
                                options,
                            )
                        }
                        placeholder={props.placeholder}
                        showPlaceholderWhenReadOnly
                        editable={props.editable}
                        content={props.content}
                        onContentChanged={(content) =>
                            composerLogic.handleContentChanged(content)
                        }
                        onCancel={props.onCancel}
                        externalReferenceCounters={
                            props.externalReferenceCounters
                        }
                        context={'agent-chat'}
                        onReferenceSearchStateChange={
                            props.onReferenceSearchStateChange
                        }
                        onInitialDisplayReady={() => {
                            props.logic.markComposerInitialDisplayReady(
                                props.editorId,
                            )
                        }}
                    />
                </UnifiedComposer>
            </div>
        )

        // Mounted from the first open on, so a closed composer skips its work.
        const openRouterKeyManagerOverlay =
            composerUi.isOpenRouterKeyManagerOpen ||
            composerState.hasOpenedOpenRouterKeyManager ? (
                <AIChatModelPickerOverlay
                    isOpen={composerUi.isOpenRouterKeyManagerOpen}
                    onClose={() =>
                        props.logic.setComposerOpenRouterKeyManagerOpen(
                            props.editorId,
                            false,
                        )
                    }
                    openRouterKeyDraft={props.openRouterKeyDraft}
                    openRouterKeyStatus={props.openRouterKeyStatus}
                    isSavingOpenRouterKey={props.isSavingOpenRouterKey}
                    openRouterKeyMutationResult={
                        props.openRouterKeyMutationResult
                    }
                    openRouterKeyOptimisticStatus={
                        props.openRouterKeyOptimisticStatus
                    }
                    onOpenRouterKeyDraftChange={
                        props.onOpenRouterKeyDraftChange
                    }
                    onSaveOpenRouterKey={props.onSaveOpenRouterKey}
                    onRemoveOpenRouterKey={props.onRemoveOpenRouterKey}
                    availableModelsError={props.availableModelsError}
                />
            ) : null

        if (!props.showAnonymousSignupGate) {
            return (
                <>
                    {composer}
                    {openRouterKeyManagerOverlay}
                </>
            )
        }

        return (
            <>
                <div
                    data-testid={'ai-chat-anonymous-signup-gate'}
                    className={cn('group/signup-gate', 'relative w-full')}
                >
                    <div>{composer}</div>
                    <div
                        className={
                            'absolute inset-0 z-1 flex flex-col items-center justify-center gap-2 p-3 box-border text-center opacity-0 pointer-events-none group-hover/signup-gate:opacity-100 group-hover/signup-gate:pointer-events-auto group-focus-within/signup-gate:opacity-100 group-focus-within/signup-gate:pointer-events-auto'
                        }
                    >
                        <span>Sign up to ask questions.</span>
                        <Button
                            onClick={() => {
                                window.location.assign(getMemexUrl('/auth'))
                            }}
                            variant="default"
                            size="sm"
                        >
                            {'Sign up'}
                        </Button>
                    </div>
                </div>
                {openRouterKeyManagerOverlay}
            </>
        )
    },
)

type AgentChatComposerPreviewProps = Pick<
    AIChatInputProps,
    | 'editorId'
    | 'onConfirm'
    | 'onCancel'
    | 'placeholder'
    | 'minHeight'
    | 'editable'
    | 'editMode'
    | 'focusWhenReady'
    | 'content'
    | 'onContentChanged'
    | 'onDraftContentChanged'
    | 'onReferenceSearchStateChange'
    | 'hidePrimaryAction'
    | 'hideMentionAction'
    | 'hideModelSelector'
    | 'hideFooterActions'
    | 'disableVoiceInput'
    | 'showBeforeInitialDisplayReady'
>

const DEFAULT_AGENT_CHAT_PREVIEW_MODELS: AIChatSelectedModel[] =
    DEFAULT_AI_CHAT_SELECTED_MODEL_IDS.map((id) => ({ id }))

export const AgentChatComposerPreview = forwardRef<
    MemexEditorRef,
    AgentChatComposerPreviewProps
>((props, ref) => {
    const context = useUIContext()
    // The global values AIChatLogic reacts to (auth gate).
    const globalState = useLogicState(context.globalLogic)
    const hasUser = globalState.user != null
    const hasAuthSession = globalState.hasAuthSession
    const logicInputs1 = {
        hasUser,
        hasAuthSession,
        events: context.events,
        uiCapabilities: context.uiCapabilities,
        shadowRoot: context.shadowRoot,
        disableThreadBootstrap: true,
    }
    const { logic } = useLogic({
        LogicClass: AIChatLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: logicInputs1,
    })
    return (
        <AIChatInput
            logic={logic}
            debugAskAIEnabled={isAskAIGlobalDebugOverrideEnabled()}
            ref={ref}
            editorId={props.editorId}
            minHeight={props.minHeight}
            selectedModelValue={DEFAULT_AI_CHAT_MODEL}
            onSelectedModelChange={() => undefined}
            selectedThinkingLevel={'auto'}
            onSelectedThinkingLevelChange={() => undefined}
            selectedModels={DEFAULT_AGENT_CHAT_PREVIEW_MODELS}
            selectedModelIds={DEFAULT_AI_CHAT_SELECTED_MODEL_IDS}
            hasOpenRouterKey={false}
            isModelPickerOpen={false}
            onModelPickerToggle={() => undefined}
            openRouterKeyDraft={''}
            openRouterKeyStatus={null}
            onOpenRouterKeyDraftChange={() => undefined}
            onSaveOpenRouterKey={() => undefined}
            availableModelsLoadState={'pristine'}
            availableModelsError={null}
            onConfirm={props.onConfirm}
            onCancel={props.onCancel}
            placeholder={props.placeholder}
            editable={props.editable}
            editMode={props.editMode}
            focusWhenReady={props.focusWhenReady}
            content={props.content}
            onContentChanged={props.onContentChanged}
            onDraftContentChanged={props.onDraftContentChanged}
            hidePrimaryAction={props.hidePrimaryAction}
            hideMentionAction={props.hideMentionAction}
            hideModelSelector={props.hideModelSelector}
            hideFooterActions={props.hideFooterActions}
            disableVoiceInput={props.disableVoiceInput ?? true}
            showBeforeInitialDisplayReady={props.showBeforeInitialDisplayReady}
            onReferenceSearchStateChange={props.onReferenceSearchStateChange}
        />
    )
})

type AIChatMessageComposerProps = {
    logic: AIChatLogic
    viewProps: AgentChatViewProps
    msg: AIChatState['messages'][number]
    index: number
    isLastMessage: boolean
    isSentUserMessage: boolean
    isActiveDraftMessage: boolean
    isUnifiedPrimaryComposer: boolean | undefined
    isRunningComposer: boolean
    resolvedEditMode: 'edit' | 'view'
    debugAskAIEnabled: boolean
    canUseCustomModels: boolean
    usesProviderNativeModelSelector: boolean
    canChangeSelectedModel: boolean
    isAIChatReadOnly: boolean
    isAnonymousAuthBlocked: boolean
    showAnonymousSignupGate: boolean
    hasAssistantResponse: boolean
    shouldShowEmptyUnifiedComposerTitle: boolean
    isUnifiedComposerActive: boolean
    externalReferenceCounters: Record<string, number>
}

/**
 * Passes the message and view props to the composer input. These props can
 * change when the chat view renders again.
 */
const AIChatMessageComposer = ({
    logic,
    viewProps,
    msg,
    index,
    isLastMessage,
    isSentUserMessage,
    isActiveDraftMessage,
    isUnifiedPrimaryComposer,
    isRunningComposer,
    resolvedEditMode,
    debugAskAIEnabled,
    canUseCustomModels,
    usesProviderNativeModelSelector,
    canChangeSelectedModel,
    isAIChatReadOnly,
    isAnonymousAuthBlocked,
    showAnonymousSignupGate,
    hasAssistantResponse,
    shouldShowEmptyUnifiedComposerTitle,
    isUnifiedComposerActive,
    externalReferenceCounters,
}: AIChatMessageComposerProps) => (
    <AIChatMessageComposerInput
        logic={logic}
        viewProps={viewProps}
        msg={msg}
        index={index}
        isLastMessage={isLastMessage}
        isSentUserMessage={isSentUserMessage}
        isActiveDraftMessage={isActiveDraftMessage}
        isUnifiedPrimaryComposer={isUnifiedPrimaryComposer}
        isRunningComposer={isRunningComposer}
        resolvedEditMode={resolvedEditMode}
        debugAskAIEnabled={debugAskAIEnabled}
        canUseCustomModels={canUseCustomModels}
        usesProviderNativeModelSelector={usesProviderNativeModelSelector}
        canChangeSelectedModel={canChangeSelectedModel}
        isAIChatReadOnly={isAIChatReadOnly}
        isAnonymousAuthBlocked={isAnonymousAuthBlocked}
        showAnonymousSignupGate={showAnonymousSignupGate}
        hasAssistantResponse={hasAssistantResponse}
        shouldShowEmptyUnifiedComposerTitle={
            shouldShowEmptyUnifiedComposerTitle
        }
        isUnifiedComposerActive={isUnifiedComposerActive}
        externalReferenceCounters={externalReferenceCounters}
    />
)

/**
 * Observes the model, key and per-message fields of the chat state that the
 * input shows, so it renders again only when one of them changes.
 */
const AIChatMessageComposerInput = ({
    logic,
    viewProps,
    msg,
    index,
    isLastMessage,
    isSentUserMessage,
    isActiveDraftMessage,
    isUnifiedPrimaryComposer,
    isRunningComposer,
    resolvedEditMode,
    debugAskAIEnabled,
    canUseCustomModels,
    usesProviderNativeModelSelector,
    canChangeSelectedModel,
    isAIChatReadOnly,
    isAnonymousAuthBlocked,
    showAnonymousSignupGate,
    hasAssistantResponse,
    shouldShowEmptyUnifiedComposerTitle,
    isUnifiedComposerActive,
    externalReferenceCounters,
}: AIChatMessageComposerProps) => {
    const context = useUIContext()
    const globalState = useLogicState(context.globalLogic)
    const settingsState = useLogicState(context.globalLogic.plugins.settings)
    const state = useLogicState(logic)
    const viewSource = logic.getViewSource({
        state,
        storedAiChatSettings: settingsState.settings?.aiChat,
        userEntitlements: globalState.user?.entitlements,
    })
    return (
        <AIChatInput
            logic={logic}
            debugAskAIEnabled={debugAskAIEnabled}
            editorId={logic.getEditorCacheId(msg.id.toString())}
            onContentRendered={() => {
                if (isSentUserMessage) {
                    logic.restoreUserMessageFromStoredContent(msg.id)
                }
            }}
            onInitialDisplayReady={() =>
                logic.markInitialComposerEditorReady(
                    logic.getEditorCacheId(msg.id.toString()),
                )
            }
            onFocus={() => {
                logic.setActiveEditorId(msg.id.toString())
                logic.setEditMode(msg.id.toString(), 'edit')
            }}
            onConfirm={(options) =>
                logic.confirmMessage(msg, {
                    index,
                    isLastMessage,
                    debugAskAIEnabled,
                    options,
                })
            }
            onCancel={() => logic.cancelMessageEdit(msg.id.toString())}
            selectedModelValue={logic.getSelectedModelPickerValueFor(
                viewSource,
            )}
            onSelectedModelChange={(value) => void logic.selectModel(value)}
            selectedThinkingLevel={logic.getSelectedThinkingLevelFor(
                viewSource,
            )}
            onSelectedThinkingLevelChange={(value) =>
                void logic.setSelectedThinkingLevel(value)
            }
            selectedModels={logic.getSelectedModelsFor(viewSource)}
            modelPickerProviders={logic.getModelPickerProvidersFor(viewSource)}
            modelPickerModels={logic.getModelPickerModelsFor(viewSource)}
            favoriteModelIds={logic.getFavoriteModelIdsFor(viewSource)}
            onToggleFavoriteModel={(value) =>
                void logic.toggleFavoriteModel(value)
            }
            onSelectFavoriteModel={logic.selectFavoriteModel}
            selectedSpeed={logic.getSelectedSpeedFor(viewSource)}
            onSelectedSpeedChange={(value) =>
                void logic.setSelectedSpeed(value)
            }
            includeWebResults={logic.getIncludeWebResultsFor(viewSource)}
            onIncludeWebResultsToggle={() =>
                void logic.toggleIncludeWebResults()
            }
            onReconnectProvider={logic.requestProviderReconnectFor}
            modelPreferenceError={state.modelPreferenceError}
            selectedModelIds={logic.getOpenRouterSelectedModelIdsFor(
                viewSource,
            )}
            hasOpenRouterKey={
                canUseCustomModels &&
                logic.getHasValidOpenRouterApiKeyFor(viewSource)
            }
            openRouterKeyStatus={logic.getOpenRouterApiKeyStatusFor(viewSource)}
            isSavingOpenRouterKey={state.openRouterKeySaveState === 'running'}
            openRouterKeySaveError={state.openRouterKeySaveError}
            openRouterKeyMutationResult={state.openRouterKeyMutationResult}
            openRouterKeyOptimisticStatus={state.openRouterKeyOptimisticStatus}
            canUseCustomModels={canUseCustomModels}
            providerNativeModelSelector={usesProviderNativeModelSelector}
            modelSelectionEnabled={canChangeSelectedModel}
            isModelLoading={logic.isChatModelLoadingFor(viewSource)}
            onRequestModelSelectionUpgrade={() =>
                void logic.requestUpgradeForModelSelection()
            }
            onRequestModelAccessSetup={
                usesProviderNativeModelSelector &&
                state.providerRuntimeConnectionState !== 'configured'
                    ? logic.requestProviderForInsufficientCredits
                    : undefined
            }
            isModelPickerOpen={state.isModelPickerOpen}
            onModelSelectorOpen={logic.loadSelectedModelMetadata}
            onRefreshModels={logic.refreshSelectedModelMetadata}
            isRefreshingModels={
                state.providerRuntimeModelsLoadState === 'running' ||
                state.availableModelsLoadState === 'running'
            }
            onModelPickerToggle={(isOpen) =>
                void logic.setModelPickerOpen(isOpen)
            }
            openRouterKeyDraft={state.openRouterKeyDraft}
            onOpenRouterKeyDraftChange={logic.setOpenRouterKeyDraft}
            onSaveOpenRouterKey={() =>
                void logic.saveOpenRouterKeyAndLoadModels()
            }
            onRemoveOpenRouterKey={() => void logic.removeOpenRouterKey()}
            availableModelsLoadState={
                usesProviderNativeModelSelector &&
                !logic.getHasValidOpenRouterApiKeyFor(viewSource)
                    ? state.providerRuntimeModelsLoadState
                    : state.availableModelsLoadState
            }
            availableModelsError={
                usesProviderNativeModelSelector &&
                !logic.getHasValidOpenRouterApiKeyFor(viewSource)
                    ? state.providerRuntimeModelsLoadError
                    : state.availableModelsLoadError
            }
            isRunning={isRunningComposer}
            onStop={() => logic.stopStream({ preservePartialResponse: true })}
            queuedFollowUpMessages={
                isLastMessage ? state.queuedFollowUpMessages : undefined
            }
            onSteerQueuedFollowUpMessage={(messageId) =>
                void logic
                    .steerQueuedFollowUpMessage(messageId)
                    .catch((error) =>
                        logic.handleQueuedFollowUpSteeringError(error),
                    )
            }
            steeringQueuedFollowUpId={
                isLastMessage ? state.steeringQueuedFollowUpId : undefined
            }
            editingQueuedFollowUpId={
                isLastMessage && msg.llmMessage == null
                    ? state.editingQueuedFollowUpId
                    : undefined
            }
            sendsDuringRun={
                state.isStreaming && isLastMessage && msg.llmMessage == null
            }
            runCanSteer={state.isStreaming && state.activeRunSupportsSteering}
            onAlternateSend={() =>
                logic.sendFollowUpWhileRunning(Number(msg.id), true)
            }
            onEditLatestQueuedFollowUpMessage={() =>
                logic.editLatestQueuedFollowUp()
            }
            hidePrimaryAction={viewProps.readOnly}
            placeholder={
                shouldShowEmptyUnifiedComposerTitle
                    ? 'Ask questions about everything you saved or organise your library'
                    : 'Ask anything. Reference content with @'
            }
            mobileMinHeight={
                shouldShowEmptyUnifiedComposerTitle
                    ? EMPTY_MOBILE_DASHBOARD_COMPOSER_MIN_HEIGHT
                    : undefined
            }
            editable={!isAIChatReadOnly}
            submitLabel={isSentUserMessage ? 'Rerun' : 'Send'}
            focusWhenReady={
                isUnifiedComposerActive &&
                isLastMessage &&
                !msg.llmMessage &&
                resolvedEditMode === 'edit'
            }
            content={msg.content}
            onContentChanged={(content) => {
                if (debugAskAIEnabled) {
                    context.services.logger.debug(
                        '[AskAI][ai-chat-view] onContentChanged',
                        {
                            messageId: msg.id,
                        },
                    )
                }
                logic.handleMessageContentChanged(msg.id.toString(), content)
            }}
            onDraftContentChanged={(content) => {
                if (debugAskAIEnabled) {
                    context.services.logger.debug(
                        '[AskAI][ai-chat-view] onDraftContentChanged',
                        {
                            messageId: msg.id,
                        },
                    )
                }
                logic.handleMessageContentChanged(msg.id.toString(), content)
            }}
            editMode={resolvedEditMode}
            isSearchOpen={state.isSearchOpen?.[msg.id]}
            onSearchToggle={(isOpen) =>
                logic.setSearchOpen(msg.id.toString(), isOpen)
            }
            onSearchSelect={(entity) => {
                return logic.handleSearchSelect(msg.id.toString(), entity)
            }}
            isTagPickerOpen={state.isTagPickerOpen?.[msg.id]}
            onTagPickerToggle={(isOpen) =>
                logic.setTagPickerOpen(msg.id.toString(), isOpen)
            }
            onTagSelect={(tag) => logic.handleTagSelect(msg.id.toString(), tag)}
            externalReferenceCounters={externalReferenceCounters}
            isUnifiedSurface={viewProps.isUnifiedSurface}
            isActiveDraft={isActiveDraftMessage}
            isTopLevelUnifiedDraft={false}
            isUnifiedPrimaryComposer={isUnifiedPrimaryComposer}
            onShareThread={
                hasAssistantResponse ? logic.openShareDropdown : undefined
            }
            onReferenceSearchStateChange={
                viewProps.onReferenceSearchStateChange
            }
            {...viewProps}
            readOnly={isAIChatReadOnly}
            onReadOnlyActivation={
                isAnonymousAuthBlocked ||
                viewProps.onAnonymousAuthRequest != null
                    ? viewProps.onAnonymousAuthRequest
                    : undefined
            }
            showAnonymousSignupGate={showAnonymousSignupGate}
        />
    )
}

export const AgentChatView: FC<AgentChatViewProps> = (
    props: AgentChatViewProps,
) => {
    const context = useUIContext()
    // The global values AIChatLogic reacts to (auth gate) and
    // the ones render derives the model, credit and draft values from.
    const globalState = useLogicState(context.globalLogic)
    const settingsState = useLogicState(context.globalLogic.plugins.settings)
    const hasUser = globalState.user != null
    const hasAuthSession = globalState.hasAuthSession
    const userEntitlements = globalState.user?.entitlements
    const storedAiChatSettings = settingsState.settings?.aiChat
    const logicInputs2 = {
        hasUser,
        hasAuthSession,
        events: context.events,
        uiCapabilities: context.uiCapabilities,
        shadowRoot: context.shadowRoot,
        ...props,
        controlledThreadHistorySidebarIsOpen:
            props.controlledHistorySidebarState?.isOpen,
    }
    const { state, logic } = useLogic({
        LogicClass: AIChatLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: logicInputs2,
    })
    const viewSource = logic.getViewSource({
        state,
        storedAiChatSettings,
        userEntitlements,
    })
    const {
        state: { counters: externalReferenceCounters },
    } = useLogic({
        LogicClass: AIChatReferenceCountersLogic,
        deps: {},
        inputs: {
            referenceMap: state.referenceMap,
            contentEntities: globalState.contentEntities,
        },
    })
    const shouldShowProviderConnectionGate =
        props.requireProviderConnection === true &&
        !state.isHistoryOnlyThread &&
        state.providerRuntimeConnectionState === 'unconfigured'
    const canUseCustomModels = logic.canUseCustomAiModels
    const debugAskAIEnabled =
        state.debugAskAIEnabled || isAskAIGlobalDebugOverrideEnabled()
    const popoverOverlay1 = useOverlay({
        kind: 'popover',
        onClose: logic.closeShareDropdown,
        targetRef: state.shareAnchorElement ?? null,
        placement: 'bottom-end',
        width: 320,
        portalContainer: context.shadowRoot ?? undefined,
        isOpen: state.isShareDropdownOpen,
    })
    if (debugAskAIEnabled) {
        context.services.logger.debug('[AskAI][ai-chat-view] render', {
            threadId: state.threadId,
            agentSessionId: props.agentSessionId ?? state.threadId,
            draftEditorGeneration: state.draftEditorGeneration,
            loadState: state.loadState,
            threadLoadState: state.threadLoadState,
            isStreaming: state.isStreaming,
            authGateState: state.authGateState,
            externalUnifiedComposerHostPresent:
                props.renderUnifiedSurface != null,
            renderTopLevelComposerExternally:
                props.renderTopLevelComposerExternally,
            messages: state.messages.map((message) => ({
                id: message.id,
                role: message.llmMessage?.role ?? 'draft',
            })),
        })
    }

    const sentMessages = state.messages.filter(
        (m) => m.llmMessage !== undefined,
    )
    const hasAssistantResponse = state.messages.some(
        (message) => message.llmMessage?.role === 'assistant',
    )
    const latestCompletedAssistantMessageId = state.messages
        .toReversed()
        .find((message) => message.llmMessage?.role === 'assistant')?.id
    const lastMessageIndex = state.messages.length - 1
    const lastMessage =
        lastMessageIndex >= 0 ? state.messages[lastMessageIndex] : null
    const latestSentUserMessage = state.messages
        .toReversed()
        .find((message) => message.llmMessage?.role === 'user')
    const latestSentUserMessageId = latestSentUserMessage?.id ?? null
    const isStreamingMessage = state.isStreaming
    const optimisticReadContentIds =
        isStreamingMessage && latestSentUserMessage
            ? [
                  ...extractReferencesFromTiptapJSON({
                      content: latestSentUserMessage.content.content ?? [],
                  }).referenceContentIds,
              ]
            : []
    const hasThreadLoadError =
        state.threadLoadState === 'error' &&
        typeof state.threadLoadError === 'string' &&
        state.threadLoadError.trim().length > 0
    const hasSendMessageError =
        typeof state.sendMessageError === 'string' &&
        state.sendMessageError.trim().length > 0
    const isThreadSwitching = state.threadLoadState === 'running'
    const shouldShowThreadLoadingSkeleton = isThreadSwitching
    const isAnonymousAuthBlocked = state.authGateState === 'blocked'
    const isAIChatReadOnly =
        props.readOnly === true ||
        isAnonymousAuthBlocked ||
        state.isHistoryOnlyThread
    const isSurfaceActive = props.isSurfaceActive !== false
    // Effect: 250 ms timer that preloads the lazy reference search and tag picker chunks once the chat is idle.
    useEffect(() => {
        if (
            !isSurfaceActive ||
            state.loadState === 'running' ||
            isThreadSwitching ||
            state.isStreaming
        ) {
            return
        }

        const timeoutId = window.setTimeout(() => {
            void Promise.all([
                loadInlineReferenceSearchComponent(),
                loadInlineTagPickerComponent(),
            ]).catch((error) => {
                context.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'AI chat inline overlay preloading',
                        errorClass: 'red',
                    },
                })
            })
        }, 250)
        return () => window.clearTimeout(timeoutId)
    }, [
        context.bgModules.errorHandling,
        isSurfaceActive,
        isThreadSwitching,
        state.isStreaming,
        state.loadState,
    ])
    const canCreateSharedThreadLink =
        !isAIChatReadOnly &&
        Boolean(state.threadId) &&
        sentMessages.length > 0 &&
        state.threadLoadState !== 'running'
    const currentSharedThreadLink = state.threadId
        ? (state.sharedThreadLinks.find(
              (link) => link.contentId === state.threadId,
          ) ?? null)
        : null
    const canShareThread =
        canCreateSharedThreadLink && hasAssistantResponse && !state.isStreaming
    const activeDraftMessage =
        lastMessageIndex >= 0 &&
        state.messages[lastMessageIndex]?.llmMessage == null
            ? state.messages[lastMessageIndex]
            : null
    const activeDraftMessageId = activeDraftMessage?.id ?? null
    const activeDraftEditMode =
        activeDraftMessageId == null
            ? null
            : (state.editModes?.[activeDraftMessageId] ?? 'view')
    const activeDraftEditorId =
        activeDraftMessageId == null
            ? null
            : logic.getEditorCacheId(activeDraftMessageId.toString())
    const isInitialDraftComposerReady =
        activeDraftEditorId != null &&
        logic.isInitialComposerEditorReady(activeDraftEditorId, state)
    const hasPendingInstantExecuteCommand =
        activeDraftEditorId != null &&
        logic.hasPendingInstantExecuteCommand(activeDraftEditorId, state)
    // From its first frame an instant execute shows the draft as sent and the
    // run as working; the composer that sends it stays mounted but hidden.
    const instantExecuteDraft =
        activeDraftMessage != null &&
        activeDraftEditorId != null &&
        !state.isStreaming &&
        logic.isInstantExecuteInFlight(activeDraftEditorId, state)
            ? activeDraftMessage
            : null
    // A model the client knows is unusable gets its error instead of a run.
    const instantExecuteShowsWorking =
        instantExecuteDraft != null &&
        (logic.isChatModelLoadingFor(viewSource) ||
            logic.getSendModelErrorFor(viewSource) == null)
    const instantExecuteDraftContent =
        instantExecuteDraft != null && activeDraftEditorId != null
            ? logic.getInstantExecuteDraftContent(
                  activeDraftEditorId,
                  instantExecuteDraft.content,
                  state,
              )
            : null
    const instantExecuteAssistantRowId =
        instantExecuteShowsWorking && instantExecuteDraft != null
            ? Number(instantExecuteDraft.id) + 1
            : null
    const instantExecuteReadContentIds = instantExecuteDraftContent
        ? [
              ...extractReferencesFromTiptapJSON({
                  content: instantExecuteDraftContent.content ?? [],
              }).referenceContentIds,
          ]
        : []
    const isInstantExecuteDraftActive =
        hasPendingInstantExecuteCommand || instantExecuteDraft != null
    const shouldRenderTopLevelComposerExternally =
        props.isUnifiedSurface === true &&
        props.renderTopLevelComposerExternally === true &&
        props.renderUnifiedSurface != null
    const hasChatLoadingState =
        state.loadState === 'running' ||
        state.threadLoadState === 'running' ||
        state.isStreaming

    const isVanillaChatThread =
        sentMessages.length === 0 && !hasChatLoadingState && !hasThreadLoadError
    const shouldExternalizeActiveDraft =
        shouldRenderTopLevelComposerExternally &&
        sentMessages.length === 0 &&
        !isInstantExecuteDraftActive &&
        !shouldShowThreadLoadingSkeleton
    const shouldRenderThreadLoadErrorExternally =
        hasThreadLoadError && shouldExternalizeActiveDraft
    const shouldRenderThreadLoadErrorInMessageList =
        hasThreadLoadError && !shouldRenderThreadLoadErrorExternally
    const shouldUseThreadMessageListPadding =
        props.isUnifiedSurface === true &&
        shouldRenderTopLevelComposerExternally &&
        (sentMessages.length > 0 ||
            shouldShowThreadLoadingSkeleton ||
            isInstantExecuteDraftActive ||
            shouldRenderThreadLoadErrorInMessageList)
    const hasThreadTimelineRows =
        instantExecuteDraft != null ||
        state.messages.length > (activeDraftMessage == null ? 0 : 1)
    // List padding lets thread rows scroll under the floating top bar.
    const threadTopInsetClassName = 'pt-(--memex-search-results-top-offset,0px)'
    const shouldInsetThreadTimeline =
        shouldUseThreadMessageListPadding && hasThreadTimelineRows
    const shouldRenderThreadMessages =
        !isThreadSwitching &&
        state.messages.length > 0 &&
        (!hasThreadLoadError || shouldRenderThreadLoadErrorExternally)
    const isSidebarDisplay = props.displayContext === 'sidebar'
    const shouldCenterEmptyUnifiedComposer =
        props.centerEmptyUnifiedComposer === true &&
        props.displayContext === 'dashboard' &&
        isVanillaChatThread
    const shouldShowEmptyUnifiedComposerTitle =
        shouldCenterEmptyUnifiedComposer ||
        (props.showEmptyUnifiedComposerTitle === true &&
            props.displayContext === 'dashboard' &&
            isVanillaChatThread)
    const isUnifiedComposerActive = props.isUnifiedComposerActive !== false
    // The templates mount with the draft, so their list loads while the editor
    // starts, and show once the editor is on screen.
    const shouldRenderPromptTemplates =
        !isAIChatReadOnly &&
        activeDraftEditorId != null &&
        !isThreadSwitching &&
        !isStreamingMessage &&
        !isInstantExecuteDraftActive &&
        !hasThreadLoadError &&
        sentMessages.length === 0
    const renderPromptTemplates = () => (
        <PromptTemplates
            onTemplateSelect={(template) => {
                preloadThreadTimeline(context.bgModules.errorHandling)
                void logic.applyPromptTemplate(template)
            }}
            modelPicker={{
                providers: logic.getModelPickerProvidersFor(viewSource),
                modelsByProvider: logic.getModelPickerModelsFor(viewSource),
                favoriteModelIds: logic.getFavoriteModelIdsFor(viewSource),
                onToggleFavoriteModel: (value) =>
                    void logic.toggleFavoriteModel(value),
                onOpen: () => void logic.loadSelectedModelMetadata(),
                onRefreshModels: logic.refreshSelectedModelMetadata,
                isRefreshingModels:
                    state.providerRuntimeModelsLoadState === 'running' ||
                    state.availableModelsLoadState === 'running',
                modelLoadError:
                    state.modelPreferenceError ??
                    state.providerRuntimeModelsLoadError ??
                    state.availableModelsLoadError,
                onReconnectProvider: logic.requestProviderReconnectFor,
            }}
        />
    )
    const renderThreadLoadError = () => (
        <Alert
            data-testid={'thread-load-error-banner'}
            variant={'warning'}
            className={'m-4'}
        >
            <AlertTitle>Failed to load thread</AlertTitle>
            <AlertDescription className={'whitespace-pre-wrap break-words'}>
                {state.threadLoadError}
            </AlertDescription>
        </Alert>
    )
    const renderSendMessageError = (inset?: boolean) => (
        <Alert
            data-testid={'ai-chat-send-error-banner'}
            variant={'error'}
            className={inset ? 'm-4' : undefined}
        >
            <CircleAlertIcon />
            <AlertTitle>Could not send message</AlertTitle>
            <AlertDescription className={'whitespace-pre-wrap break-words'}>
                {state.sendMessageError}
            </AlertDescription>
            <AlertAction>
                <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Dismiss error"
                    onClick={logic.dismissSendMessageError}
                >
                    <XIcon />
                </Button>
            </AlertAction>
        </Alert>
    )

    const renderUserComposer = (
        msg: (typeof state.messages)[number],
        index: number,
        isActiveDraftMessage: boolean,
    ) => {
        const isLastMessage = index === lastMessageIndex
        const isSentUserMessage = msg.llmMessage?.role === 'user'
        const resolvedEditMode = state.editModes?.[msg.id] ?? 'view'
        const isStreamingSentMessage =
            state.isStreaming &&
            isSentUserMessage &&
            sentMessages.length > 0 &&
            sentMessages[sentMessages.length - 1]?.id === msg.id
        const isFollowUpDraftComposer =
            isActiveDraftMessage && sentMessages.length > 0
        const isRunningComposer =
            state.isStreaming &&
            (isActiveDraftMessage ||
                (isStreamingSentMessage && activeDraftMessage == null)) &&
            !(isFollowUpDraftComposer && hasNonWhitespaceText(msg.content)) &&
            // An edit of a queued message owns the composer: no Stop then.
            !(isActiveDraftMessage && state.editingQueuedFollowUpId != null)
        const isUnifiedPrimaryComposer =
            props.isUnifiedSurface &&
            isActiveDraftMessage &&
            resolvedEditMode === 'edit'
        const shouldRenderExternally =
            shouldExternalizeActiveDraft && isUnifiedPrimaryComposer
        const showAnonymousSignupGate =
            isAnonymousAuthBlocked &&
            isFollowUpDraftComposer &&
            props.readOnly !== true

        const composer = (
            <div className={'w-full'}>
                <AIChatMessageComposer
                    key={`${logic.getEditorCacheId(msg.id.toString())}:${
                        state.draftEditorGeneration
                    }`}
                    logic={logic}
                    viewProps={props}
                    msg={msg}
                    index={index}
                    isLastMessage={isLastMessage}
                    isSentUserMessage={isSentUserMessage}
                    isActiveDraftMessage={isActiveDraftMessage}
                    isUnifiedPrimaryComposer={isUnifiedPrimaryComposer}
                    isRunningComposer={isRunningComposer}
                    resolvedEditMode={resolvedEditMode}
                    debugAskAIEnabled={debugAskAIEnabled}
                    canUseCustomModels={canUseCustomModels}
                    usesProviderNativeModelSelector={
                        AIChatLogic.usesProviderNativeModelSelector
                    }
                    canChangeSelectedModel={AIChatLogic.canChangeSelectedModel}
                    isAIChatReadOnly={isAIChatReadOnly}
                    isAnonymousAuthBlocked={isAnonymousAuthBlocked}
                    showAnonymousSignupGate={showAnonymousSignupGate}
                    hasAssistantResponse={hasAssistantResponse}
                    shouldShowEmptyUnifiedComposerTitle={
                        shouldShowEmptyUnifiedComposerTitle
                    }
                    isUnifiedComposerActive={isUnifiedComposerActive}
                    externalReferenceCounters={externalReferenceCounters}
                />
            </div>
        )

        if (!shouldRenderExternally) {
            return composer
        }

        return (
            <div
                data-testid={'ai-chat-external-unified-composer'}
                data-empty-dashboard-centered={String(
                    shouldCenterEmptyUnifiedComposer,
                )}
                className={cn(
                    'mx-auto w-full max-w-184 px-3 pt-1 pb-3 flex flex-col gap-3 sm:px-6',
                    isSidebarDisplay && 'px-1.5 sm:px-3',
                    isUnifiedComposerActive
                        ? 'relative visible pointer-events-auto'
                        : 'absolute inset-0 invisible pointer-events-none',
                )}
            >
                {shouldShowEmptyUnifiedComposerTitle ? (
                    <MessagePanel
                        icon={<LibraryIcon />}
                        title={
                            <>
                                Your knowledge at
                                <br />
                                your fingertips
                            </>
                        }
                        size="compact"
                        className="flex-none"
                    />
                ) : null}
                {composer}
                {hasSendMessageError && (
                    <div className={'w-full'}>{renderSendMessageError()}</div>
                )}
                {shouldRenderPromptTemplates && (
                    <div
                        className={cn(
                            'w-full',
                            !isInitialDraftComposerReady && 'hidden',
                        )}
                    >
                        {renderPromptTemplates()}
                    </div>
                )}
                {shouldRenderThreadLoadErrorExternally && (
                    <div className={'w-full'}>{renderThreadLoadError()}</div>
                )}
            </div>
        )
    }

    const canShowThreadHistorySidebar =
        (!isAIChatReadOnly || state.isHistoryOnlyThread) &&
        props.sharedThreadEntities == null
    const shouldUseFullscreenThreadHistorySidebar =
        state.threadHistorySidebarAvailableWidth > 0 &&
        state.threadHistorySidebarAvailableWidth <
            AI_CHAT_HISTORY_FULLSCREEN_MAX_WIDTH_PX
    const resolvedThreadHistorySidebarMode: ContextSidebarMode =
        shouldUseFullscreenThreadHistorySidebar
            ? 'fullscreen'
            : (props.controlledHistorySidebarState?.mode ??
              state.threadHistorySidebarMode)
    const isThreadHistorySidebarVisible =
        props.controlledHistorySidebarState?.isOpen ??
        (state.showThreadHistory && state.isThreadHistorySidebarOpen)
    const usesControlledDashboardHistorySidebar =
        props.controlledHistorySidebarState != null
    const shouldUseThreadHistoryMobileBottomSheet =
        props.renderHistorySidebarAsBottomSheet === true &&
        canShowThreadHistorySidebar
    const shouldRenderThreadHistoryAsMobileBottomSheet =
        shouldUseThreadHistoryMobileBottomSheet && isThreadHistorySidebarVisible
    const threadHistorySidebarContentProps: AIChatHistorySidebarContentProps = {
        touchMode: !globalState.deviceInfo.shouldUseHoverInteractions,
        threadMenu: state.threadHistoryMenu,
        menuPortalContainer: context.shadowRoot,
        onOpenThreadMenu: logic.openThreadHistoryMenu,
        onCloseThreadMenu: logic.closeThreadHistoryMenu,
        history: logic.plugins.threadHistory,
        activeThreadId: state.threadId,
        loadingThreadId: state.loadingThreadId,
        deletingThreadId: state.deletingThreadId,
        deleteErrorMessage: state.deleteThreadError,
        isNewThreadDisabled: logic.getIsNewThreadDisabledFor(viewSource),
        onCreateNewThread: () => void logic.createNewThreadWithConfirmation(),
        onSelectThread: (threadId) => {
            if (state.loadingThreadId === threadId) {
                return
            }

            logic.loadThread(threadId)
        },
        onDeleteThread: (threadId) => void logic.deleteThread(threadId),
    }
    const threadHistorySidebar =
        !canShowThreadHistorySidebar ||
        shouldUseThreadHistoryMobileBottomSheet ? null : usesControlledDashboardHistorySidebar ? (
            <AIChatHistorySidebarContent
                {...threadHistorySidebarContentProps}
            />
        ) : (
            <AIChatHistorySidebar
                isOpen={isThreadHistorySidebarVisible}
                mode={resolvedThreadHistorySidebarMode}
                isDockedInline={resolvedThreadHistorySidebarMode === 'locked'}
                {...threadHistorySidebarContentProps}
                onToggleOpen={
                    props.controlledHistorySidebarState?.onToggleOpen ??
                    logic.toggleThreadHistorySidebar
                }
                onMouseLeave={
                    props.controlledHistorySidebarState?.onMouseLeave ??
                    (resolvedThreadHistorySidebarMode === 'overlay'
                        ? logic.closeThreadHistorySidebarOverlayPreview
                        : undefined)
                }
            />
        )
    const mobileThreadHistorySidebar =
        shouldRenderThreadHistoryAsMobileBottomSheet &&
        typeof document !== 'undefined' ? (
            <MobileBottomSheetPortal
                portalContainer={context.shadowRoot ?? document.body}
                title={'Chat history'}
                ariaLabel={'Chat history'}
                contentVariant={'content'}
                bodyPadding={'default'}
                panelHeight={'90vh'}
                panelTestId={'dashboard-mobile-chat-history-sheet'}
                headerActions={
                    <Button
                        onClick={
                            threadHistorySidebarContentProps.onCreateNewThread
                        }
                        disabled={
                            threadHistorySidebarContentProps.isNewThreadDisabled
                        }
                        variant="default"
                        size="sm"
                    >
                        <PlusIcon className="shrink-0" />
                        {'New chat'}
                    </Button>
                }
                onClose={logic.hideThreadHistorySidebar}
            >
                <div className="flex flex-auto min-h-0">
                    <AIChatHistorySidebarContent
                        {...threadHistorySidebarContentProps}
                        showNewChatButton={false}
                        compactSheetLayout
                    />
                </div>
            </MobileBottomSheetPortal>
        ) : null
    const shouldRenderThreadHistorySidebarExternally =
        threadHistorySidebar != null &&
        props.externalHistorySidebarHost != null &&
        (usesControlledDashboardHistorySidebar ||
            resolvedThreadHistorySidebarMode === 'locked')
    const externalThreadHistorySidebar =
        shouldRenderThreadHistorySidebarExternally
            ? createPortal(
                  threadHistorySidebar,
                  props.externalHistorySidebarHost as HTMLElement,
              )
            : null
    const isThreadHistorySidebarLockedExpanded =
        isThreadHistorySidebarVisible &&
        resolvedThreadHistorySidebarMode === 'locked'
    const shouldShowDashboardNewChatButton =
        resolvedThreadHistorySidebarMode !== 'locked'
    const shouldShowDashboardHistoryButton =
        props.showDashboardHistoryButton === true &&
        canShowThreadHistorySidebar &&
        !isThreadHistorySidebarLockedExpanded
    const shouldShowInlineDashboardHistoryButton =
        props.displayContext === 'dashboard' &&
        props.isUnifiedSurface !== true &&
        canShowThreadHistorySidebar &&
        !isThreadHistorySidebarLockedExpanded
    const handleDashboardHistoryButtonClick =
        props.controlledHistorySidebarState?.onToggleOpen ??
        logic.previewThreadHistorySidebarOverlay
    const isInExternalTopBar =
        props.externalTopBarLeadingHost != null &&
        props.externalTopBarActionsHost != null
    const externalTopBarButtons = isInExternalTopBar ? (
        <>
            {createPortal(
                <>
                    {shouldShowDashboardHistoryButton && (
                        <div
                            data-ai-chat-history-toggle={'true'}
                            className={'inline-flex'}
                        >
                            <GlassButton
                                onClick={handleDashboardHistoryButtonClick}
                                size="top-bar"
                                aria-label="History"
                            >
                                <ClockIcon
                                    className={MOBILE_GLASS_TOP_ICON_CLASS}
                                />
                            </GlassButton>
                        </div>
                    )}
                    {shouldShowDashboardNewChatButton && (
                        <GlassButton
                            disabled={logic.getIsNewThreadDisabledFor(
                                viewSource,
                            )}
                            onClick={() =>
                                void logic.createNewThreadWithConfirmation()
                            }
                            size="top-bar"
                            aria-label="New Chat"
                        >
                            <PlusIcon className={MOBILE_GLASS_TOP_ICON_CLASS} />
                        </GlassButton>
                    )}
                </>,
                props.externalTopBarLeadingHost as HTMLElement,
            )}
            {createPortal(
                <GlassButton
                    ref={(element) => logic.setShareButtonElement(element)}
                    disabled={!canShareThread}
                    onClick={logic.openShareDropdown}
                    size="top-bar"
                    className="order-last"
                    aria-label="Share thread"
                >
                    <Share2Icon className={MOBILE_GLASS_TOP_ICON_CLASS} />
                </GlassButton>,
                props.externalTopBarActionsHost as HTMLElement,
            )}
        </>
    ) : null
    const externalDashboardTopBar =
        props.isUnifiedSurface === true &&
        props.renderUnifiedSurface != null &&
        isUnifiedComposerActive &&
        !isInExternalTopBar ? (
            <div
                className={
                    'w-full min-h-14 box-border flex items-center justify-between gap-3'
                }
            >
                <div className={'min-w-0 flex items-center gap-1.5'}>
                    {shouldShowDashboardHistoryButton && (
                        <div
                            data-ai-chat-history-toggle={'true'}
                            className={'inline-flex'}
                        >
                            <Button
                                onClick={handleDashboardHistoryButtonClick}
                                variant="ghost"
                                size="sm"
                            >
                                <ClockIcon className="shrink-0" />
                                {'History'}
                            </Button>
                        </div>
                    )}
                </div>
                <div className={'flex-none flex items-center gap-1.5'}>
                    {shouldShowDashboardNewChatButton && (
                        <Button
                            disabled={logic.getIsNewThreadDisabledFor(
                                viewSource,
                            )}
                            onClick={() =>
                                void logic.createNewThreadWithConfirmation()
                            }
                            variant="secondary"
                            size="sm"
                        >
                            <PlusIcon className="shrink-0" />
                            {'New Chat'}
                        </Button>
                    )}
                </div>
            </div>
        ) : null

    const hasComposerSlot =
        shouldExternalizeActiveDraft && activeDraftEditMode === 'edit'
    // With messages on screen the composer overlays the timeline, which ends
    // with space for it; otherwise it sits below the list.
    const shouldOverlayThreadComposer =
        hasThreadTimelineRows && activeDraftMessage != null && !hasComposerSlot
    const content = (
        <div
            ref={(element) => logic.setChatSurfaceElement(element)}
            data-memex-t3-chat=""
            style={CHAT_TYPOGRAPHY_STYLE}
            className={
                'flex flex-col h-full min-h-0 overflow-hidden relative w-full text-sm leading-relaxed text-foreground antialiased'
            }
        >
            <ConfirmationDialog logic={logic.plugins.confirmation} />
            {externalTopBarButtons}
            {externalThreadHistorySidebar}
            {mobileThreadHistorySidebar}
            <div
                className={'relative flex-1 min-h-0 w-full flex items-stretch'}
            >
                {props.controlledHistorySidebarState == null &&
                    !shouldRenderThreadHistorySidebarExternally &&
                    threadHistorySidebar}
                <div
                    className={'relative flex-1 min-w-0 min-h-0 flex flex-col'}
                >
                    {shouldShowProviderConnectionGate ? (
                        <ProviderConnectionGate
                            bgModules={context.bgModules}
                            services={context.services}
                            isDashboard={props.displayContext === 'dashboard'}
                            onConnected={logic.refreshProviderRuntimeConnection}
                        />
                    ) : (
                        <>
                            {((!props.isUnifiedSurface && !isAIChatReadOnly) ||
                                props.onClose) && (
                                <div
                                    className={
                                        'relative p-2 shrink-0 flex items-center border-b'
                                    }
                                >
                                    <Toolbar className={'items-center'}>
                                        {shouldShowInlineDashboardHistoryButton && (
                                            <div
                                                data-ai-chat-history-toggle={
                                                    'true'
                                                }
                                                className={'inline-flex'}
                                            >
                                                <Button
                                                    onClick={
                                                        handleDashboardHistoryButtonClick
                                                    }
                                                    variant="ghost"
                                                    size="sm"
                                                >
                                                    <ClockIcon className="shrink-0" />
                                                    {'History'}
                                                </Button>
                                            </div>
                                        )}
                                    </Toolbar>
                                    <div
                                        className={
                                            'absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-2'
                                        }
                                    >
                                        {shouldShowInlineDashboardHistoryButton &&
                                            shouldShowDashboardNewChatButton && (
                                                <Button
                                                    disabled={logic.getIsNewThreadDisabledFor(
                                                        viewSource,
                                                    )}
                                                    onClick={() =>
                                                        void logic.createNewThreadWithConfirmation()
                                                    }
                                                    variant="secondary"
                                                    size="sm"
                                                >
                                                    <PlusIcon className="shrink-0" />
                                                    {'New Chat'}
                                                </Button>
                                            )}
                                        {props.onClose && (
                                            <Button
                                                onClick={props.onClose}
                                                aria-label={'Close AI chat'}
                                                variant="ghost"
                                                size="icon-sm"
                                            >
                                                <XIcon className="shrink-0" />
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            )}
                            <div
                                className={cn(
                                    'relative w-full min-w-0 h-full min-h-0 mx-auto my-0 flex-1 flex flex-col items-center',
                                    props.isUnifiedSurface
                                        ? 'max-w-184'
                                        : 'max-w-none',
                                    props.useExternalInnerColumn &&
                                        'max-w-full m-0',
                                )}
                            >
                                <div
                                    data-testid={'ai-chat-message-list'}
                                    onScroll={logic.handleMessageListScroll}
                                    ref={(element) =>
                                        logic.setMessageListElement(element)
                                    }
                                    className={cn(
                                        'flex-auto overflow-hidden flex flex-col box-border w-full max-w-184 relative min-h-0',
                                        'justify-normal',
                                        shouldExternalizeActiveDraft ||
                                            shouldInsetThreadTimeline
                                            ? 'pt-0'
                                            : shouldUseThreadMessageListPadding
                                              ? threadTopInsetClassName
                                              : 'pt-0',
                                        shouldUseThreadMessageListPadding
                                            ? 'pr-2'
                                            : 'pr-0',
                                        shouldUseThreadMessageListPadding
                                            ? 'pl-2'
                                            : 'pl-0',
                                        shouldUseThreadMessageListPadding &&
                                            isSidebarDisplay &&
                                            'px-1',
                                    )}
                                >
                                    {!(
                                        shouldExternalizeActiveDraft ||
                                        shouldInsetThreadTimeline
                                    ) && !shouldUseThreadMessageListPadding ? (
                                        <div
                                            aria-hidden="true"
                                            className="h-(--memex-ai-chat-content-top-offset) shrink-0"
                                        />
                                    ) : null}
                                    {shouldShowThreadLoadingSkeleton && (
                                        <>
                                            <div
                                                aria-hidden={'true'}
                                                data-testid={
                                                    'ai-chat-thread-loading-skeleton'
                                                }
                                                className={
                                                    'flex w-full min-h-19 p-3 box-border pointer-events-none'
                                                }
                                            >
                                                <Skeleton
                                                    className={
                                                        'w-full h-9 box-border'
                                                    }
                                                />
                                            </div>
                                            {AI_CHAT_THREAD_SKELETON_BLOCKS.map(
                                                (lineWidths, blockIndex) => (
                                                    <div
                                                        key={blockIndex}
                                                        aria-hidden={'true'}
                                                        className={
                                                            'flex py-2 px-2 pointer-events-none'
                                                        }
                                                    >
                                                        <div
                                                            className={
                                                                'flex flex-1 min-w-0 flex-col gap-2.5 pt-0.5'
                                                            }
                                                        >
                                                            {lineWidths.map(
                                                                (
                                                                    lineWidth,
                                                                    lineIndex,
                                                                ) => (
                                                                    <Skeleton
                                                                        key={
                                                                            lineIndex
                                                                        }
                                                                        className={
                                                                            'max-w-full h-3.75'
                                                                        }
                                                                        style={{
                                                                            width: lineWidth,
                                                                        }}
                                                                    />
                                                                ),
                                                            )}
                                                        </div>
                                                    </div>
                                                ),
                                            )}
                                        </>
                                    )}
                                    {shouldRenderThreadLoadErrorInMessageList &&
                                        renderThreadLoadError()}
                                    {hasSendMessageError &&
                                        (!shouldRenderThreadMessages ||
                                            activeDraftMessage == null) &&
                                        renderSendMessageError(true)}
                                    {state.isHistoryOnlyThread && (
                                        <Alert className={'m-4'}>
                                            <AlertTitle>
                                                This chat is read-only
                                            </AlertTitle>
                                            <AlertDescription>
                                                This chat used an older AI
                                                runtime that is no longer
                                                available. Your messages are
                                                still here, but this
                                                conversation can’t be continued.
                                                Start a new chat to keep going.
                                            </AlertDescription>
                                            {props.readOnly !== true && (
                                                <AlertAction>
                                                    <Button
                                                        onClick={() =>
                                                            void logic.createNewThread()
                                                        }
                                                        variant="outline"
                                                        size="sm"
                                                    >
                                                        <PlusIcon className="shrink-0" />
                                                        {'New Chat'}
                                                    </Button>
                                                </AlertAction>
                                            )}
                                        </Alert>
                                    )}
                                    {shouldRenderThreadMessages && (
                                        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                                            {/* The draft alone has no rows,
                                            so an empty thread keeps the
                                            list's space without the list. */}
                                            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                                                {hasThreadTimelineRows ? (
                                                    <ThreadTimeline
                                                        key={
                                                            state.threadTimelineKey
                                                        }
                                                        threadLoadState={
                                                            state.threadLoadState
                                                        }
                                                        findButtonHost={
                                                            isInExternalTopBar
                                                                ? props.externalTopBarActionsHost
                                                                : undefined
                                                        }
                                                        rows={state.messages.flatMap(
                                                            (
                                                                message,
                                                                index,
                                                            ) => {
                                                                if (
                                                                    instantExecuteDraft !=
                                                                        null &&
                                                                    instantExecuteDraftContent !=
                                                                        null &&
                                                                    message.id ===
                                                                        instantExecuteDraft.id
                                                                )
                                                                    return [
                                                                        {
                                                                            id: message.id,
                                                                            role: 'user' as const,
                                                                            content:
                                                                                instantExecuteDraftContent,
                                                                            text: '',
                                                                        },
                                                                        ...(instantExecuteAssistantRowId ==
                                                                        null
                                                                            ? []
                                                                            : [
                                                                                  {
                                                                                      id: instantExecuteAssistantRowId,
                                                                                      role: 'assistant' as const,
                                                                                      content:
                                                                                          {
                                                                                              type: 'doc',
                                                                                              content:
                                                                                                  [],
                                                                                          },
                                                                                      text: '',
                                                                                  },
                                                                              ]),
                                                                    ]
                                                                if (
                                                                    index ===
                                                                        lastMessageIndex &&
                                                                    message.llmMessage ==
                                                                        null
                                                                )
                                                                    return []
                                                                const streaming =
                                                                    isStreamingMessage &&
                                                                    index ===
                                                                        state
                                                                            .messages
                                                                            .length -
                                                                            2
                                                                const role =
                                                                    message
                                                                        .llmMessage
                                                                        ?.role ===
                                                                    'user'
                                                                        ? ('user' as const)
                                                                        : ('assistant' as const)
                                                                const rawMarkdown =
                                                                    streaming
                                                                        ? (state.streamingMarkdown ??
                                                                          '')
                                                                        : getMessageMarkdown(
                                                                              message,
                                                                          )
                                                                const displayedError =
                                                                    message.error &&
                                                                    message.errorCode ===
                                                                        'INSUFFICIENT_CREDITS'
                                                                        ? logic.getInsufficientCreditsDisplayMessageFor(
                                                                              viewSource,
                                                                          )
                                                                        : message.error
                                                                return [
                                                                    {
                                                                        id: message.id,
                                                                        role,
                                                                        content:
                                                                            message.content,
                                                                        text:
                                                                            !streaming &&
                                                                            role ===
                                                                                'assistant' &&
                                                                            shouldSuppressErrorBodyMarkdown(
                                                                                {
                                                                                    text: rawMarkdown,
                                                                                    error: message.error,
                                                                                    displayedError,
                                                                                },
                                                                            )
                                                                                ? ''
                                                                                : rawMarkdown,
                                                                    },
                                                                ]
                                                            },
                                                        )}
                                                        targetMessageId={
                                                            state.targetMessageId
                                                        }
                                                        disableAutoScroll={
                                                            props.disableAutoScroll
                                                        }
                                                        footer={
                                                            <QueuedFollowUps
                                                                messages={
                                                                    state.queuedFollowUpMessages
                                                                }
                                                                canSteer={
                                                                    state.isStreaming &&
                                                                    state.activeRunSupportsSteering
                                                                }
                                                                steeringMessageId={
                                                                    state.steeringQueuedFollowUpId
                                                                }
                                                                editingMessageId={
                                                                    state.editingQueuedFollowUpId
                                                                }
                                                                showAll={
                                                                    state.showAllQueuedFollowUps
                                                                }
                                                                className={
                                                                    isSidebarDisplay
                                                                        ? 'px-1.5 sm:px-3'
                                                                        : undefined
                                                                }
                                                                onToggleShowAll={() =>
                                                                    logic.toggleShowAllQueuedFollowUps()
                                                                }
                                                                onSteer={(
                                                                    messageId,
                                                                ) =>
                                                                    void logic
                                                                        .steerQueuedFollowUpMessage(
                                                                            messageId,
                                                                        )
                                                                        .catch(
                                                                            (
                                                                                error,
                                                                            ) =>
                                                                                logic.handleQueuedFollowUpSteeringError(
                                                                                    error,
                                                                                ),
                                                                        )
                                                                }
                                                                onEdit={(
                                                                    messageId,
                                                                ) =>
                                                                    logic.beginQueuedFollowUpEdit(
                                                                        messageId,
                                                                    )
                                                                }
                                                                onCancelEdit={() =>
                                                                    logic.cancelQueuedFollowUpEdit()
                                                                }
                                                                onRemove={(
                                                                    messageId,
                                                                ) =>
                                                                    logic.removeQueuedFollowUpMessage(
                                                                        messageId,
                                                                    )
                                                                }
                                                                onDrop={(
                                                                    event,
                                                                    targetId,
                                                                ) =>
                                                                    logic.dropQueuedFollowUp(
                                                                        event,
                                                                        targetId,
                                                                    )
                                                                }
                                                            />
                                                        }
                                                        bottomInset={
                                                            shouldOverlayThreadComposer
                                                                ? state.threadComposerOverlayHeight
                                                                : 0
                                                        }
                                                        canQuote={
                                                            !isAIChatReadOnly &&
                                                            state.threadId !=
                                                                null
                                                        }
                                                        onQuote={(
                                                            messageId,
                                                            text,
                                                        ) =>
                                                            logic.quoteAssistantMessage(
                                                                messageId,
                                                                text,
                                                            )
                                                        }
                                                        onScrolledChange={
                                                            props.onMainContentScrolledChange
                                                        }
                                                        topInsetClassName={
                                                            shouldInsetThreadTimeline
                                                                ? threadTopInsetClassName
                                                                : undefined
                                                        }
                                                        renderRow={(
                                                            row,
                                                            _rowIndex,
                                                            findQuery,
                                                            parts,
                                                        ) => {
                                                            // The rows of an instant execute stand for the
                                                            // messages its send is about to add.
                                                            const isInstantExecuteRow =
                                                                instantExecuteDraft !=
                                                                    null &&
                                                                (row.id ===
                                                                    instantExecuteDraft.id ||
                                                                    row.id ===
                                                                        instantExecuteAssistantRowId)
                                                            const index =
                                                                isInstantExecuteRow
                                                                    ? -1
                                                                    : state.messages.findIndex(
                                                                          (
                                                                              message,
                                                                          ) =>
                                                                              message.id ===
                                                                              row.id,
                                                                      )
                                                            const msg:
                                                                | (typeof state.messages)[number]
                                                                | undefined =
                                                                isInstantExecuteRow
                                                                    ? {
                                                                          id: row.id,
                                                                          content:
                                                                              row.content,
                                                                      }
                                                                    : state
                                                                          .messages[
                                                                          index
                                                                      ]
                                                            if (!msg)
                                                                return null
                                                            const isUser =
                                                                row.role ===
                                                                'user'
                                                            const streaming =
                                                                (isInstantExecuteRow &&
                                                                    !isUser) ||
                                                                (isStreamingMessage &&
                                                                    index ===
                                                                        state
                                                                            .messages
                                                                            .length -
                                                                            2)
                                                            const reasoning =
                                                                streaming
                                                                    ? state.streamingReasoning
                                                                    : state
                                                                          .reasoningByMessageId[
                                                                          String(
                                                                              msg.id,
                                                                          )
                                                                      ]
                                                            const reasoningKey =
                                                                'reasoning:' +
                                                                msg.id
                                                            const note =
                                                                state
                                                                    .responseNotesByMessageId[
                                                                    String(
                                                                        msg.id,
                                                                    )
                                                                ]
                                                            const showActivity =
                                                                streaming ||
                                                                (!isStreamingMessage &&
                                                                    msg.id ===
                                                                        latestCompletedAssistantMessageId)
                                                            const displayedError =
                                                                msg.error &&
                                                                msg.errorCode ===
                                                                    'INSUFFICIENT_CREDITS'
                                                                    ? logic.getInsufficientCreditsDisplayMessageFor(
                                                                          viewSource,
                                                                      )
                                                                    : msg.error
                                                            const hideAssistantBody =
                                                                !isUser &&
                                                                !streaming &&
                                                                shouldSuppressErrorBodyMarkdown(
                                                                    {
                                                                        text: row.text,
                                                                        error: msg.error,
                                                                        displayedError,
                                                                    },
                                                                )
                                                            return (
                                                                <TimelineMessageRow
                                                                    id={`message-${msg.id}`}
                                                                    align={
                                                                        isUser
                                                                            ? 'end'
                                                                            : 'start'
                                                                    }
                                                                    className={cn(
                                                                        isSidebarDisplay &&
                                                                            'px-1.5 sm:px-3',
                                                                        isUser &&
                                                                            'pb-0',
                                                                        !isUser &&
                                                                            (showActivity ||
                                                                                index >
                                                                                    0) &&
                                                                            'pt-1',
                                                                    )}
                                                                    data-message-role={
                                                                        row.role
                                                                    }
                                                                    data-assistant-response-state={
                                                                        isUser
                                                                            ? undefined
                                                                            : msg.error
                                                                              ? 'error'
                                                                              : streaming
                                                                                ? 'streaming'
                                                                                : 'complete'
                                                                    }
                                                                >
                                                                    <TimelineMessageContent>
                                                                        {isUser &&
                                                                        !isInstantExecuteRow &&
                                                                        state
                                                                            .editModes[
                                                                            String(
                                                                                msg.id,
                                                                            )
                                                                        ] ===
                                                                            'edit' &&
                                                                        !isAIChatReadOnly ? (
                                                                            renderUserComposer(
                                                                                msg,
                                                                                index,
                                                                                false,
                                                                            )
                                                                        ) : (
                                                                            <div
                                                                                className={cn(
                                                                                    'min-w-0',
                                                                                    isUser &&
                                                                                        'ml-auto w-fit max-w-4/5 rounded-2xl bg-muted px-3 py-2 text-sm leading-relaxed',
                                                                                )}
                                                                            >
                                                                                {!isUser &&
                                                                                showActivity ? (
                                                                                    <parts.AgentRunActivity
                                                                                        agentChat={getAgentChatState(
                                                                                            state,
                                                                                        )}
                                                                                        activityNowMs={
                                                                                            state.agentActivityNowMs
                                                                                        }
                                                                                        isStreaming={
                                                                                            streaming
                                                                                        }
                                                                                        hasAnswerText={
                                                                                            row.text.trim()
                                                                                                .length >
                                                                                            0
                                                                                        }
                                                                                        isHistoryExpanded={
                                                                                            state.isAgentActivityHistoryExpanded
                                                                                        }
                                                                                        expandedSectionIds={
                                                                                            state.expandedAgentActivitySectionIds
                                                                                        }
                                                                                        optimisticReadContentIds={
                                                                                            isInstantExecuteRow
                                                                                                ? instantExecuteReadContentIds
                                                                                                : streaming
                                                                                                  ? optimisticReadContentIds
                                                                                                  : []
                                                                                        }
                                                                                        isTranscribingPostVideo={
                                                                                            streaming &&
                                                                                            state.transcribingPostVideoPreparationId !=
                                                                                                null
                                                                                        }
                                                                                        approvalActionSelections={
                                                                                            state.approvalActionSelections
                                                                                        }
                                                                                        decidingApprovalIds={
                                                                                            state.decidingApprovalIds
                                                                                        }
                                                                                        onApprove={(
                                                                                            approval,
                                                                                        ) =>
                                                                                            void logic.approveSelectedAgentActions(
                                                                                                approval,
                                                                                            )
                                                                                        }
                                                                                        onReject={(
                                                                                            approval,
                                                                                        ) =>
                                                                                            void logic.rejectAgentApproval(
                                                                                                approval,
                                                                                            )
                                                                                        }
                                                                                        onToggleAction={
                                                                                            logic.toggleAgentApprovalAction
                                                                                        }
                                                                                        onToggleHistory={
                                                                                            logic.toggleAgentActivityHistory
                                                                                        }
                                                                                        onToggleSection={
                                                                                            logic.toggleAgentActivitySection
                                                                                        }
                                                                                    />
                                                                                ) : null}
                                                                                {reasoning ? (
                                                                                    <Accordion
                                                                                        value={
                                                                                            state
                                                                                                .expandedAgentActivitySectionIds[
                                                                                                reasoningKey
                                                                                            ]
                                                                                                ? [
                                                                                                      reasoningKey,
                                                                                                  ]
                                                                                                : []
                                                                                        }
                                                                                        onValueChange={() =>
                                                                                            logic.toggleAgentActivitySection(
                                                                                                reasoningKey,
                                                                                            )
                                                                                        }
                                                                                    >
                                                                                        <AccordionItem
                                                                                            value={
                                                                                                reasoningKey
                                                                                            }
                                                                                        >
                                                                                            <AccordionTrigger className="justify-start [&_[data-slot=accordion-indicator]]:ml-0">
                                                                                                <span className="inline-flex items-center gap-2">
                                                                                                    <BrainIcon className="size-4 shrink-0" />
                                                                                                    {streaming ? (
                                                                                                        <span className="relative overflow-hidden">
                                                                                                            Thinking…
                                                                                                            <ActivityShimmerOverlay>
                                                                                                                Thinking…
                                                                                                            </ActivityShimmerOverlay>
                                                                                                        </span>
                                                                                                    ) : (
                                                                                                        'Thought'
                                                                                                    )}
                                                                                                </span>
                                                                                            </AccordionTrigger>
                                                                                            <AccordionPanel>
                                                                                                <parts.ChatMarkdown
                                                                                                    text={
                                                                                                        reasoning
                                                                                                    }
                                                                                                    counters={
                                                                                                        externalReferenceCounters
                                                                                                    }
                                                                                                    streaming={
                                                                                                        streaming
                                                                                                    }
                                                                                                />
                                                                                            </AccordionPanel>
                                                                                        </AccordionItem>
                                                                                    </Accordion>
                                                                                ) : null}
                                                                                {msg.error ? (
                                                                                    <Alert variant="warning">
                                                                                        <CircleAlertIcon />
                                                                                        <AlertTitle>
                                                                                            Response
                                                                                            interrupted
                                                                                        </AlertTitle>
                                                                                        <AlertDescription>
                                                                                            {
                                                                                                displayedError
                                                                                            }
                                                                                        </AlertDescription>
                                                                                        {msg.errorCode ===
                                                                                            'INSUFFICIENT_CREDITS' &&
                                                                                        !isAIChatReadOnly ? (
                                                                                            <AlertAction>
                                                                                                <Button
                                                                                                    variant="outline"
                                                                                                    size="sm"
                                                                                                    onClick={() =>
                                                                                                        logic.requestProviderForInsufficientCredits()
                                                                                                    }
                                                                                                >
                                                                                                    Add
                                                                                                    provider
                                                                                                </Button>
                                                                                                {logic.getShouldOfferUpgradeForInsufficientCreditsFor(
                                                                                                    viewSource,
                                                                                                ) ? (
                                                                                                    <Button
                                                                                                        variant="outline"
                                                                                                        size="sm"
                                                                                                        onClick={() =>
                                                                                                            void logic.requestUpgradeForInsufficientCredits()
                                                                                                        }
                                                                                                    >
                                                                                                        Upgrade
                                                                                                    </Button>
                                                                                                ) : null}
                                                                                            </AlertAction>
                                                                                        ) : msg.errorCode ===
                                                                                              'authentication_required' &&
                                                                                          !isAIChatReadOnly ? (
                                                                                            <AlertAction>
                                                                                                <Button
                                                                                                    variant="outline"
                                                                                                    size="sm"
                                                                                                    onClick={
                                                                                                        logic.requestProviderReconnect
                                                                                                    }
                                                                                                >
                                                                                                    Reconnect
                                                                                                </Button>
                                                                                            </AlertAction>
                                                                                        ) : null}
                                                                                    </Alert>
                                                                                ) : null}
                                                                                {!isUser ? (
                                                                                    <SteeredMessagesList
                                                                                        messages={
                                                                                            state
                                                                                                .steeredMessagesByMessageId[
                                                                                                String(
                                                                                                    msg.id,
                                                                                                )
                                                                                            ] ??
                                                                                            []
                                                                                        }
                                                                                    />
                                                                                ) : null}
                                                                                {hideAssistantBody ? null : (
                                                                                    <div data-chat-message-body="">
                                                                                        {isUser ? (
                                                                                            <MemexEditor
                                                                                                key={
                                                                                                    isInstantExecuteRow
                                                                                                        ? 'instant-execute'
                                                                                                        : 'sent'
                                                                                                }
                                                                                                editorId={
                                                                                                    isInstantExecuteRow
                                                                                                        ? `instant-execute-preview-${msg.id}`
                                                                                                        : logic.getEditorCacheId(
                                                                                                              String(
                                                                                                                  msg.id,
                                                                                                              ),
                                                                                                          )
                                                                                                }
                                                                                                content={
                                                                                                    msg.content
                                                                                                }
                                                                                                type="user"
                                                                                                editable={
                                                                                                    false
                                                                                                }
                                                                                                context="agent-chat"
                                                                                                externalReferenceCounters={
                                                                                                    externalReferenceCounters
                                                                                                }
                                                                                                highlightQuery={
                                                                                                    findQuery
                                                                                                }
                                                                                                onConfirm={() => {}}
                                                                                                onCancel={() => {}}
                                                                                            />
                                                                                        ) : (
                                                                                            <parts.ChatMarkdown
                                                                                                text={
                                                                                                    row.text
                                                                                                }
                                                                                                content={
                                                                                                    msg.content
                                                                                                }
                                                                                                counters={
                                                                                                    externalReferenceCounters
                                                                                                }
                                                                                                findQuery={
                                                                                                    findQuery
                                                                                                }
                                                                                                streaming={
                                                                                                    streaming
                                                                                                }
                                                                                                citationSource={
                                                                                                    !streaming
                                                                                                        ? msg.id
                                                                                                        : undefined
                                                                                                }
                                                                                            />
                                                                                        )}
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        )}
                                                                        {!streaming &&
                                                                        !msg.error ? (
                                                                            <div
                                                                                className={cn(
                                                                                    'flex items-center gap-1 text-muted-foreground',
                                                                                    isUser
                                                                                        ? 'pt-1 justify-end opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100'
                                                                                        : 'pt-2 justify-start',
                                                                                )}
                                                                            >
                                                                                <EditorCopyButton
                                                                                    logger={
                                                                                        context
                                                                                            .services
                                                                                            .logger
                                                                                    }
                                                                                    onCopy={(
                                                                                        format,
                                                                                    ) =>
                                                                                        logic.copyMessage(
                                                                                            msg.id,
                                                                                            format,
                                                                                        )
                                                                                    }
                                                                                />
                                                                                {isUser ? (
                                                                                    !isAIChatReadOnly &&
                                                                                    state
                                                                                        .editModes[
                                                                                        String(
                                                                                            msg.id,
                                                                                        )
                                                                                    ] !==
                                                                                        'edit' ? (
                                                                                        <Button
                                                                                            variant="ghost"
                                                                                            size="icon-xs"
                                                                                            aria-label="Edit message"
                                                                                            onClick={() =>
                                                                                                logic.setEditMode(
                                                                                                    String(
                                                                                                        msg.id,
                                                                                                    ),
                                                                                                    'edit',
                                                                                                )
                                                                                            }
                                                                                        >
                                                                                            <PencilIcon />
                                                                                        </Button>
                                                                                    ) : null
                                                                                ) : !isAIChatReadOnly ? (
                                                                                    <Button
                                                                                        variant="ghost"
                                                                                        size="icon-xs"
                                                                                        aria-label={
                                                                                            note
                                                                                                ? 'Open note'
                                                                                                : 'Save as note'
                                                                                        }
                                                                                        title={
                                                                                            note
                                                                                                ? 'Open note'
                                                                                                : 'Save as note'
                                                                                        }
                                                                                        onClick={() =>
                                                                                            logic.openOrCreateResponseNote(
                                                                                                msg.id,
                                                                                                note !=
                                                                                                    null,
                                                                                            )
                                                                                        }
                                                                                    >
                                                                                        {note ? (
                                                                                            <CheckIcon />
                                                                                        ) : (
                                                                                            <FilePlus2Icon />
                                                                                        )}
                                                                                    </Button>
                                                                                ) : null}
                                                                            </div>
                                                                        ) : null}
                                                                        {!isUser &&
                                                                        isAnonymousAuthBlocked &&
                                                                        props.readOnly !==
                                                                            true &&
                                                                        msg.id ===
                                                                            latestCompletedAssistantMessageId ? (
                                                                            <Alert
                                                                                role="status"
                                                                                className="mt-2"
                                                                            >
                                                                                <AlertTitle>
                                                                                    Search
                                                                                    &amp;
                                                                                    share
                                                                                    your
                                                                                    summaries.
                                                                                </AlertTitle>
                                                                                <AlertDescription>
                                                                                    For
                                                                                    free,
                                                                                    forever.
                                                                                </AlertDescription>
                                                                                <AlertAction>
                                                                                    <Button
                                                                                        onClick={() =>
                                                                                            window.location.assign(
                                                                                                getMemexUrl(
                                                                                                    '/auth',
                                                                                                ),
                                                                                            )
                                                                                        }
                                                                                    >
                                                                                        Sign
                                                                                        up
                                                                                    </Button>
                                                                                </AlertAction>
                                                                            </Alert>
                                                                        ) : null}
                                                                    </TimelineMessageContent>
                                                                </TimelineMessageRow>
                                                            )
                                                        }}
                                                    />
                                                ) : null}
                                            </div>
                                            {activeDraftMessage ? (
                                                <div
                                                    ref={
                                                        shouldOverlayThreadComposer
                                                            ? logic.setThreadComposerOverlayElement
                                                            : undefined
                                                    }
                                                    className={cn(
                                                        'px-3 pt-2 pb-3 sm:px-6',
                                                        isSidebarDisplay &&
                                                            'px-1.5 sm:px-3',
                                                        // As in T3 Code, the composer floats over the end of the timeline.
                                                        shouldOverlayThreadComposer
                                                            ? 'pointer-events-none absolute inset-x-0 bottom-0 z-20'
                                                            : 'shrink-0',
                                                    )}
                                                >
                                                    <div
                                                        className={cn(
                                                            'pointer-events-auto flex flex-col gap-2',
                                                            instantExecuteDraft !=
                                                                null &&
                                                                'hidden',
                                                        )}
                                                    >
                                                        {!hasComposerSlot &&
                                                            hasSendMessageError &&
                                                            (shouldOverlayThreadComposer ? (
                                                                <div className="rounded-xl bg-background">
                                                                    {renderSendMessageError()}
                                                                </div>
                                                            ) : (
                                                                renderSendMessageError()
                                                            ))}
                                                        {!hasComposerSlot &&
                                                            renderUserComposer(
                                                                activeDraftMessage,
                                                                lastMessageIndex,
                                                                true,
                                                            )}
                                                    </div>
                                                </div>
                                            ) : null}
                                        </div>
                                    )}
                                    {shouldRenderPromptTemplates &&
                                        !shouldExternalizeActiveDraft && (
                                            <div
                                                className={cn(
                                                    'h-full flex items-start justify-center pt-2 pr-2 pb-2 pl-2',
                                                    shouldExternalizeActiveDraft
                                                        ? 'pt-0'
                                                        : 'pt-6',
                                                    !isInitialDraftComposerReady &&
                                                        'hidden',
                                                )}
                                            >
                                                {renderPromptTemplates()}
                                            </div>
                                        )}
                                </div>
                            </div>
                        </>
                    )}
                </div>
                {state.isModelAccessSetupOpen ? (
                    <ProviderConnectionOverlay
                        onClose={() => logic.setModelAccessSetupOpen(false)}
                        bgModules={context.bgModules}
                        services={context.services}
                        isDashboard={props.displayContext === 'dashboard'}
                        title={'Access premium models'}
                        subtitle={
                            'Add an API key or subscription to access premium models.'
                        }
                        onConnected={logic.connectModelAccess}
                    />
                ) : null}
            </div>
            {state.isShareDropdownOpen ? (
                <Popover {...popoverOverlay1.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={state.shareAnchorElement ?? null}
                        {...popoverOverlay1.positionProps}
                        portalProps={popoverOverlay1.portalProps}
                        {...popoverOverlay1.popupProps}
                        {...popoverOverlay1.focusProps}
                        className="w-80 overflow-hidden"
                    >
                        <ChatThreadShareDropdownContent
                            canCreateLink={canShareThread}
                            shareUrl={state.shareUrl}
                            creationState={
                                state.shareCreationState === 'pristine'
                                    ? 'idle'
                                    : state.shareCreationState
                            }
                            errorMessage={state.shareCreationError}
                            existingLink={currentSharedThreadLink}
                            existingLinksLoadState={
                                state.sharedThreadLinksLoadState === 'pristine'
                                    ? 'running'
                                    : state.sharedThreadLinksLoadState
                            }
                            existingLinksError={
                                state.sharedThreadLinksLoadError
                            }
                            buildExistingLinkUrl={(link) =>
                                logic.buildPublicSharedThreadUrl(
                                    link.publicToken,
                                    state.threadId,
                                )
                            }
                            onCopyLink={logic.createSharedThreadLink}
                        />
                    </PopoverPopup>
                </Popover>
            ) : null}
        </div>
    )
    return props.renderUnifiedSurface
        ? props.renderUnifiedSurface({
              topBar: externalDashboardTopBar,
              content,
              composer:
                  !shouldShowProviderConnectionGate &&
                  shouldRenderThreadMessages &&
                  hasComposerSlot &&
                  activeDraftMessage
                      ? renderUserComposer(
                            activeDraftMessage,
                            lastMessageIndex,
                            true,
                        )
                      : null,
          })
        : content
}

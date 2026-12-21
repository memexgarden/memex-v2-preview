import type { PromptTemplateRowProps } from './prompt-template-row-props'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Field, FieldLabel } from '@/features/core/ui/coss/field'
import {
    Suspense,
    forwardRef,
    useSyncExternalStore,
    type FC,
    type MouseEvent,
    type PointerEvent,
    type ReactNode,
} from 'react'
import {
    subscribeToBrowserDeviceInfo,
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
} from '@/features/ui-environment/device-info'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Toolbar } from '@/features/core/ui/coss/toolbar'
import { Input as TextField } from '@/features/core/ui/coss/input'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
} from '@/features/core/ui/coss/input-group'
import { Label } from '@/features/core/ui/coss/label'

import { Badge } from '@/features/core/ui/coss/badge'

import { Empty as SharedEmptyState } from '@/features/core/ui/coss/empty'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import type { EmojiClickData } from '@/features/emoji-picker/ui'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'

import { Spinner as LoadingIndicator } from '@/features/core/ui/coss/spinner'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { PromptTemplateComposerLogic } from './prompt-template-composer-logic'
import {
    PromptTemplatesLogic,
    type PromptTemplateDefaults,
} from './prompt-templates-logic'
import type {
    PromptTemplate,
    PromptTemplateCollectionId,
    AIThinkingLevel,
} from '@app/common/features/prompt-templates/storage/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import { MemexEditor, type MemexEditorRef } from '@/features/editor/ui'
import type { AIChatSelectedModel } from '@app/common/features/ai-chat/types'
import { AI_CHAT_AUTO_MODEL_ID } from '@app/common/features/ai-chat/constants'
import {
    UnifiedComposer,
    UNIFIED_CHAT_THREAD_COMPOSER_MIN_HEIGHT,
} from '@/features/shared-composer/ui/composer'
import { ReferenceActionTooltip } from '@/features/shared-composer/ui/reference-action-tooltip'
import {
    AIChatModelSelectorDropdown,
    formatModelSelectorLabel,
    type AIChatModelPickerSource,
} from '@/features/agent-chat/ui/model-controls'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { ResourceRow } from '@/features/core/ui/components/resource-row'
import { Tree } from '@/features/core/ui/project-registry/tree/tree'
import {
    AtSignIcon,
    HashIcon,
    GripVerticalIcon,
    HeartIcon,
    PlusIcon,
    SearchIcon,
    SquarePenIcon,
    Trash2Icon,
    XIcon,
} from '@/features/icons'

interface PromptTemplatesProps {
    onTemplateSelect?: (template: PromptTemplate) => void
    onDefaultTemplateChange?: (template: PromptTemplate | null) => void
    collectionId?: PromptTemplateCollectionId
    selectedTemplateId?: string | null
    defaultTemplates?: PromptTemplateDefaults
    hideTemplateActions?: boolean
    heading?: string
    hideHeader?: boolean
    pickerMode?: boolean
    showTemplateSearch?: boolean
    showPickerFooter?: boolean
    pickerFooterAction?: ReactNode
    showPickerToolbar?: boolean
    pickerToolbarLeading?: ReactNode
    pickerToolbarTitle?: ReactNode
    pickerToolbarAction?: ReactNode
    pickerToolbarBelow?:
        | ReactNode
        | ((actions: {
              createTemplate: (
                  partial?: Partial<PromptTemplate>,
              ) => Promise<PromptTemplate>
          }) => ReactNode)
    onPickerClose?: () => void
    /** The chat's model list and favourites, which templates pick from. */
    modelPicker?: AIChatModelPickerSource
}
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
// The emoji picker loads when a template's icon is first changed.
const EmojiPicker = lazySurface(() =>
    import('@/features/emoji-picker/ui').then((module) => module.default),
)
export const PromptTemplates: FC<PromptTemplatesProps> = ({
    onTemplateSelect,
    onDefaultTemplateChange,
    collectionId,
    selectedTemplateId,
    defaultTemplates,
    hideTemplateActions = false,
    heading = 'Prompt templates',
    hideHeader = false,
    pickerMode = false,
    showTemplateSearch = false,
    showPickerFooter = false,
    pickerFooterAction,
    showPickerToolbar = false,
    pickerToolbarLeading,
    pickerToolbarTitle,
    pickerToolbarAction,
    pickerToolbarBelow,
    onPickerClose,
    modelPicker,
}) => {
    const tooltipDeviceInfo = useSyncExternalStore(
        subscribeToBrowserDeviceInfo,
        getBrowserDeviceInfoSnapshot,
        getDefaultBrowserDeviceInfo,
    )

    const context = useUIContext()
    const globalState = useLogicState(context.globalLogic)
    const isMobile = globalState.isMobile
    const logicInputs1 = {
        events: context.events,
        uiCapabilities: context.uiCapabilities,
        shadowRoot: context.shadowRoot,
        promptTemplateCollectionId: collectionId,
        promptTemplateDefaults: defaultTemplates,
        showTemplateSearch,
        showPickerFooter,
        onDefaultTemplateChange,
    }
    const { logic, state } = useLogic({
        LogicClass: PromptTemplatesLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: logicInputs1,
    })
    const settingsPluginState = useLogicState(
        context.globalLogic.plugins.settings,
    )
    const settings = settingsPluginState.settings
    const settingsState = { settings }
    const templates = state.templates
    const templatesLoadState = state.templatesLoadState
    const templateWritesDisabled =
        templatesLoadState !== 'success' ||
        state.saveTemplatesState === 'running' ||
        state.deleteTemplateState === 'running'
    const editingTemplate = logic.getEditingTemplate(state)
    const draft = state.draft
    const {
        isSearchOpen,
        isTagPickerOpen,
        templateSearchQuery,
        isTemplateSearchVisible,
        draggingTemplateId,
    } = state
    const {
        setAddButtonElement,
        listRef,
        templateEditorRef,
        pickerFooterSearchRef,
        pickerFooterSearchInputRef,
        setEmojiButtonElement,
    } = logic
    const { addButtonElement, emojiButtonElement } = state
    const editorOverlay = useOverlay({
        kind: 'popover',
        isOpen: editingTemplate != null && draft != null && !isMobile,
        targetRef: state.editingAnchor ?? addButtonElement,
        placement: 'bottom-start',
        onClose: () => logic.closeEditor(),
        overlayId: 'prompt-template-editor',
    })
    const emojiOverlay = useOverlay({
        kind: 'popover',
        isOpen: state.isEmojiPickerOpen,
        targetRef: emojiButtonElement,
        placement: 'bottom-start',
        onClose: () => logic.closeEmojiPicker(),
        overlayId: 'prompt-template-emoji-picker',
    })
    const promptTemplateDefaultThinkingLevel =
        logic.getPromptTemplateDefaultThinkingLevel(settingsState)
    const editorId = logic.getEditorId(state)
    const draftModelValue = logic.getDraftModelSelectionValue(state)
    const hasPickerControls = showPickerFooter || showPickerToolbar
    const mobileEditorPortalContainer =
        typeof document === 'undefined' ? null : document.body
    const shouldAnimateTemplateList =
        templatesLoadState === 'success' && templates.length > 0
    const orderedTemplates = logic.getOrderedTemplates(state)
    const filteredTemplates = logic.getFilteredTemplates(state)
    const groupedTemplates = logic.getGroupedTemplates(
        pickerMode,
        filteredTemplates,
    )
    const defaultTemplate = logic.getDefaultTemplate(state)
    const pickerToolbarBelowContent =
        typeof pickerToolbarBelow === 'function'
            ? pickerToolbarBelow({
                  createTemplate: (partial) => logic.createTemplate(partial),
              })
            : pickerToolbarBelow

    const templateEditorContent =
        editingTemplate && draft ? (
            <div className="flex w-full min-w-0 flex-col gap-4">
                <Field>
                    <FieldLabel>Title</FieldLabel>
                    <InputGroup>
                        <InputGroupAddon>
                            <ButtonComponent
                                ref={setEmojiButtonElement}
                                onClick={() => logic.openEmojiPicker()}
                                variant="ghost"
                                size="icon-xs"
                                aria-label="Choose icon"
                            >
                                {draft.icon || '😀'}
                            </ButtonComponent>
                        </InputGroupAddon>
                        <InputGroupInput
                            value={draft.title}
                            placeholder="Template title"
                            onChange={(event) =>
                                logic.updateDraft({ title: event.target.value })
                            }
                        />
                    </InputGroup>
                </Field>
                <div className="flex w-full flex-col gap-2">
                    <Label render={<span />}>Prompt</Label>
                    <PromptTemplateComposer
                        ref={templateEditorRef}
                        editorId={editorId}
                        selectedModelValue={draftModelValue}
                        selectedModelName={draft.model?.name}
                        onSelectedModelChange={logic.updateDraftModel}
                        selectedThinkingLevel={
                            draft.thinkingLevel ??
                            promptTemplateDefaultThinkingLevel
                        }
                        onSelectedThinkingLevelChange={
                            logic.updateDraftThinkingLevel
                        }
                        modelPicker={modelPicker}
                        onConfirm={() => undefined}
                        onCancel={() => undefined}
                        placeholder="Write a reusable prompt..."
                        editable
                        focusWhenReady
                        content={draft.promptContent}
                        onContentChanged={(content) =>
                            logic.updateDraft({
                                promptContent: content,
                            })
                        }
                        onDraftContentChanged={(content) =>
                            logic.updateDraft({
                                promptContent: content,
                            })
                        }
                        editMode="edit"
                        isSearchOpen={isSearchOpen}
                        onSearchToggle={logic.setSearchOpen}
                        onSearchSelect={(entity) => logic.addMention(entity.id)}
                        isTagPickerOpen={isTagPickerOpen}
                        onTagPickerToggle={logic.setTagPickerOpen}
                        onTagSelect={(tag) => logic.addMention(tag.id, tag.id)}
                        hideFooterActions
                        showModelSelectorWhenFooterHidden
                    />
                </div>
                <div className="flex items-center justify-end gap-2">
                    {logic.isEditingExistingTemplate(state) ? (
                        <ButtonComponent
                            size="sm"
                            variant="destructive-outline"
                            className="mr-auto"
                            disabled={templateWritesDisabled}
                            loading={state.deleteTemplateState === 'running'}
                            onClick={() => void logic.deleteEditingTemplate()}
                        >
                            {'Delete'}
                        </ButtonComponent>
                    ) : null}
                    <ButtonComponent
                        size="sm"
                        onClick={() => logic.closeEditor()}
                        variant={'secondary'}
                    >
                        {'Cancel'}
                    </ButtonComponent>
                    <ButtonComponent
                        size="sm"
                        disabled={templateWritesDisabled}
                        loading={state.saveEditingState === 'running'}
                        onClick={() => logic.saveEditingTemplate()}
                        variant={'default'}
                    >
                        {'Save'}
                    </ButtonComponent>
                </div>
            </div>
        ) : null

    return (
        <div
            className={cn(
                'relative w-full',
                (({ partHasPickerFooter }) =>
                    partHasPickerFooter
                        ? cn('flex', 'flex-auto', 'flex-col', 'min-h-0')
                        : '')({ partHasPickerFooter: hasPickerControls }),
                undefined,
            )}
        >
            {showPickerToolbar ? (
                <Toolbar className="z-2 grid grid-cols-3 flex-none items-center mb-4">
                    <div className="flex min-w-0 items-center justify-self-start gap-2">
                        {pickerToolbarLeading}
                    </div>
                    <span
                        className={cn('min-w-0 justify-self-center', undefined)}
                    >
                        {pickerToolbarTitle}
                    </span>
                    <div
                        className={cn(
                            'flex flex-none items-center justify-end justify-self-end gap-2',
                            undefined,
                        )}
                    >
                        {pickerToolbarAction}
                        <div
                            ref={setAddButtonElement}
                            className={cn('flex-none', undefined)}
                        >
                            <ButtonComponent
                                size="sm"
                                disabled={templateWritesDisabled}
                                aria-label="Add template"
                                onClick={() =>
                                    logic.addTemplateAndOpenEditor(
                                        addButtonElement,
                                    )
                                }
                                variant={'outline'}
                            >
                                <PlusIcon className="shrink-0" />
                                {isMobile ? undefined : 'Template'}
                            </ButtonComponent>
                        </div>
                    </div>
                </Toolbar>
            ) : null}
            {!hideHeader ? (
                <div
                    className={cn(
                        'flex items-center justify-between mb-3 px-2',
                        undefined,
                    )}
                >
                    <span className={cn('text-muted-foreground', undefined)}>
                        {heading}
                    </span>
                    {!hideTemplateActions && (
                        <div
                            ref={setAddButtonElement}
                            className={cn(undefined)}
                        >
                            <ButtonComponent
                                disabled={templateWritesDisabled}
                                aria-label="Add template"
                                onClick={() =>
                                    logic.addTemplateAndOpenEditor(
                                        addButtonElement,
                                    )
                                }
                                variant={'ghost'}
                                size="icon-sm"
                            >
                                <PlusIcon className="shrink-0" />
                            </ButtonComponent>
                        </div>
                    )}
                </div>
            ) : null}
            {isTemplateSearchVisible && !showPickerFooter ? (
                <div className={cn('mb-3', undefined)}>
                    <TextField
                        size="sm"
                        value={templateSearchQuery}
                        placeholder="Search templates"
                        onChange={(event) =>
                            logic.setTemplateSearchQuery(event.target.value)
                        }
                    />
                </div>
            ) : null}
            {hideHeader && !hideTemplateActions && !showPickerToolbar ? (
                <div
                    ref={setAddButtonElement}
                    className={cn(
                        'absolute w-0.25 h-0.25 overflow-hidden whitespace-nowrap',
                        undefined,
                    )}
                >
                    <ButtonComponent
                        disabled={templateWritesDisabled}
                        onClick={() =>
                            logic.addTemplateAndOpenEditor(addButtonElement)
                        }
                        variant={'ghost'}
                        size="icon-sm"
                    >
                        <PlusIcon className="shrink-0" />
                    </ButtonComponent>
                </div>
            ) : null}
            <Tree
                ref={listRef}
                key={templatesLoadState}
                aria-label={heading}
                className={cn(
                    hasPickerControls && 'flex-auto min-h-0 overflow-y-auto',
                )}
            >
                {showPickerToolbar && pickerToolbarBelowContent != null ? (
                    <div className="w-full">{pickerToolbarBelowContent}</div>
                ) : null}
                {templatesLoadState === 'pristine' ||
                templatesLoadState === 'running' ? (
                    <div
                        className={cn(
                            'flex justify-center py-8 px-0',
                            undefined,
                        )}
                    >
                        <LoadingIndicator />
                    </div>
                ) : templatesLoadState === 'error' ? (
                    <Alert variant="error">
                        <AlertDescription>
                            Could not load prompt templates
                        </AlertDescription>
                    </Alert>
                ) : templates.length === 0 ? (
                    <div className="px-2 py-1.5 text-muted-foreground text-sm">
                        No prompts defined yet.
                    </div>
                ) : filteredTemplates.length === 0 ? (
                    <div className="px-2 py-1.5 text-muted-foreground text-sm">
                        No templates found.
                    </div>
                ) : (
                    groupedTemplates.flatMap((group) => [
                        group.title ? (
                            <div
                                key={`group-${group.title}`}
                                className="px-2 pt-3 pb-1 text-muted-foreground text-sm"
                            >
                                {group.title}
                            </div>
                        ) : null,
                        ...group.templates.map((template) => {
                            const index = orderedTemplates.findIndex(
                                (item) => item.id === template.id,
                            )

                            return (
                                <PromptTemplateRow
                                    key={template.id}
                                    template={template}
                                    isDefault={
                                        defaultTemplate != null
                                            ? template.id === defaultTemplate.id
                                            : index === 0
                                    }
                                    isSelected={
                                        template.id === selectedTemplateId
                                    }
                                    hideActions={hideTemplateActions}
                                    alwaysShowActions={isMobile || pickerMode}
                                    canEdit={
                                        !(
                                            pickerMode &&
                                            template.isReadonly === true
                                        )
                                    }
                                    canReorder={
                                        !pickerMode ||
                                        template.isFavorite === true
                                    }
                                    showFavoriteAction={pickerMode}
                                    writesDisabled={templateWritesDisabled}
                                    dragOffset={logic.getTemplateRowOffset(
                                        template.id,
                                        state,
                                    )}
                                    isDragging={
                                        draggingTemplateId === template.id
                                    }
                                    onSelect={onTemplateSelect}
                                    onEdit={(event) => {
                                        logic.openEditor(
                                            template,
                                            event.currentTarget as HTMLElement,
                                        )
                                    }}
                                    onDelete={() => {
                                        void logic.deleteTemplate(template.id)
                                    }}
                                    onFavoriteToggle={() => {
                                        void logic.toggleTemplateFavorite(
                                            template.id,
                                        )
                                    }}
                                    onDragStart={(event) =>
                                        logic.handleTemplateDragStart({
                                            templateId: template.id,
                                            event,
                                            visibleTemplates: group.templates,
                                        })
                                    }
                                />
                            )
                        }),
                    ])
                )}
            </Tree>
            {templateEditorContent &&
                isMobile &&
                mobileEditorPortalContainer && (
                    <MobileBottomSheetPortal
                        portalContainer={mobileEditorPortalContainer}
                        title="Edit prompt"
                        ariaLabel="Edit prompt template"
                        panelHeight="90vh"
                        contentVariant="content"
                        bodyPadding="default"
                        panelTestId="prompt-template-editor-mobile-sheet"
                        onClose={() => logic.closeEditor()}
                    >
                        {templateEditorContent}
                    </MobileBottomSheetPortal>
                )}
            {templateEditorContent && !isMobile && (
                <Popover {...editorOverlay.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={state.editingAnchor ?? addButtonElement}
                        {...editorOverlay.positionProps}
                        portalProps={editorOverlay.portalProps}
                        {...editorOverlay.popupProps}
                        {...editorOverlay.focusProps}
                        className="w-130"
                    >
                        {templateEditorContent}
                    </PopoverPopup>
                </Popover>
            )}
            {state.isEmojiPickerOpen && emojiButtonElement && (
                <Popover {...emojiOverlay.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={emojiButtonElement}
                        {...emojiOverlay.positionProps}
                        portalProps={emojiOverlay.portalProps}
                        {...emojiOverlay.popupProps}
                        {...emojiOverlay.focusProps}
                        onClick={(e) => {
                            e.stopPropagation()
                        }}
                        className="w-88"
                    >
                        <div className="p-2 bg-card">
                            <EmojiPicker
                                onEmojiClick={(emojiData: EmojiClickData) => {
                                    logic.updateDraft({
                                        icon: emojiData.emoji,
                                    })
                                    logic.closeEmojiPicker()
                                }}
                            />
                        </div>
                    </PopoverPopup>
                </Popover>
            )}
            {showPickerFooter ? (
                <div
                    className={cn(
                        'z-2 flex flex-none items-center justify-between gap-2 mt-4 pt-3 pr-0 pb-0 pl-0',
                        undefined,
                    )}
                >
                    <div className={cn('flex-none min-w-max', undefined)}>
                        <ButtonComponent
                            size="sm"
                            disabled={templateWritesDisabled}
                            onClick={() =>
                                logic.addTemplateAndOpenEditor(addButtonElement)
                            }
                            variant={'outline'}
                        >
                            <PlusIcon className="shrink-0" />
                            {'Add new'}
                        </ButtonComponent>
                    </div>
                    {isTemplateSearchVisible ? (
                        <div
                            ref={pickerFooterSearchRef}
                            className={cn('flex-auto min-w-0', undefined)}
                        >
                            <TextField
                                size="sm"
                                value={templateSearchQuery}
                                ref={pickerFooterSearchInputRef}
                                placeholder="Search templates"
                                onChange={(event) =>
                                    logic.setTemplateSearchQuery(
                                        event.target.value,
                                    )
                                }
                            />
                        </div>
                    ) : (
                        <div className={cn('flex-auto min-w-0', undefined)} />
                    )}
                    <div
                        className={cn(
                            'flex items-center justify-end gap-2 flex-none',
                            undefined,
                        )}
                    >
                        {!isTemplateSearchVisible ? (
                            <LazyTooltip
                                delay={0}
                                closeDelay={0}
                                render={
                                    <ButtonComponent
                                        aria-label="Search"
                                        onClick={() =>
                                            logic.toggleTemplateSearchVisible()
                                        }
                                        variant={'ghost'}
                                        size="icon-sm"
                                    >
                                        <SearchIcon className="shrink-0" />
                                    </ButtonComponent>
                                }
                                disabled={
                                    !tooltipDeviceInfo.shouldUseHoverInteractions
                                }
                                disableHoverablePopup
                                placement={'top'}
                                offset={4}
                                content={'Search'}
                            />
                        ) : null}
                        {pickerFooterAction}
                        <LazyTooltip
                            delay={0}
                            closeDelay={0}
                            render={
                                <ButtonComponent
                                    aria-label="Close"
                                    onClick={onPickerClose}
                                    variant={'ghost'}
                                    size="icon-sm"
                                >
                                    <XIcon className="shrink-0" />
                                </ButtonComponent>
                            }
                            disabled={
                                !tooltipDeviceInfo.shouldUseHoverInteractions
                            }
                            disableHoverablePopup
                            placement={'top'}
                            offset={4}
                            content={'Close'}
                        />
                    </div>
                </div>
            ) : null}
        </div>
    )
}
const PromptTemplateRow: FC<PromptTemplateRowProps> = ({
    template,
    isDefault,
    isSelected,
    hideActions,
    alwaysShowActions,
    canEdit,
    canReorder,
    showFavoriteAction,
    writesDisabled,
    dragOffset,
    isDragging,
    onSelect,
    onEdit,
    onDelete,
    onFavoriteToggle,
    onDragStart,
}) => {
    const tooltipDeviceInfo = useSyncExternalStore(
        subscribeToBrowserDeviceInfo,
        getBrowserDeviceInfoSnapshot,
        getDefaultBrowserDeviceInfo,
    )

    const shouldShowTemplateActions = !hideActions && (canReorder || canEdit)
    const shouldShowActions = shouldShowTemplateActions || showFavoriteAction
    const favoriteLabel =
        template.isFavorite === true
            ? 'Remove from favorites'
            : 'Add to favorites'

    return (
        <ResourceRow
            data-template-id={template.id}
            itemType="option"
            role="treeitem"
            depth={0}
            title={template.title}
            leadingIcon={<span aria-hidden="true">{template.icon}</span>}
            active={isSelected}
            dragging={isDragging}
            style={{
                zIndex: isDragging ? 2 : undefined,
                transform:
                    dragOffset !== 0
                        ? `translateY(${dragOffset}px)`
                        : undefined,
            }}
            trailingContent={
                isDefault ? <Badge variant="outline">Default</Badge> : null
            }
            forceHoverActionsVisible={alwaysShowActions}
            hoverActions={
                shouldShowActions ? (
                    <>
                        {shouldShowTemplateActions && canReorder ? (
                            <LazyTooltip
                                delay={0}
                                closeDelay={0}
                                render={
                                    <ButtonComponent
                                        disabled={writesDisabled}
                                        aria-label={'Reorder prompt template'}
                                        onPointerDown={onDragStart}
                                        onClick={(event) =>
                                            event.stopPropagation()
                                        }
                                        variant={'ghost'}
                                        size="icon-xs"
                                    >
                                        <GripVerticalIcon />
                                    </ButtonComponent>
                                }
                                disabled={
                                    !tooltipDeviceInfo.shouldUseHoverInteractions
                                }
                                disableHoverablePopup
                                placement={'top'}
                                offset={4}
                                content={'Drag to reorder'}
                            />
                        ) : null}
                        {showFavoriteAction ? (
                            <LazyTooltip
                                delay={0}
                                closeDelay={0}
                                render={
                                    <ButtonComponent
                                        disabled={writesDisabled}
                                        aria-label={favoriteLabel}
                                        aria-pressed={
                                            template.isFavorite === true
                                        }
                                        onClick={(event) => {
                                            event.stopPropagation()
                                            onFavoriteToggle()
                                        }}
                                        variant={'ghost'}
                                        size="icon-xs"
                                    >
                                        <HeartIcon
                                            fill={
                                                template.isFavorite === true
                                                    ? 'currentColor'
                                                    : 'none'
                                            }
                                        />
                                    </ButtonComponent>
                                }
                                disabled={
                                    !tooltipDeviceInfo.shouldUseHoverInteractions
                                }
                                disableHoverablePopup
                                placement={'top'}
                                offset={4}
                                content={favoriteLabel}
                            />
                        ) : null}
                        {shouldShowTemplateActions && canEdit ? (
                            <LazyTooltip
                                delay={0}
                                closeDelay={0}
                                render={
                                    <ButtonComponent
                                        aria-label="Edit prompt template"
                                        onClick={(event) => {
                                            event.stopPropagation()
                                            onEdit(event)
                                        }}
                                        variant={'ghost'}
                                        size="icon-xs"
                                    >
                                        <SquarePenIcon />
                                    </ButtonComponent>
                                }
                                disabled={
                                    !tooltipDeviceInfo.shouldUseHoverInteractions
                                }
                                disableHoverablePopup
                                placement={'top'}
                                offset={4}
                                content={'Edit'}
                            />
                        ) : null}
                        {shouldShowTemplateActions && canEdit ? (
                            <LazyTooltip
                                delay={0}
                                closeDelay={0}
                                render={
                                    <ButtonComponent
                                        disabled={writesDisabled}
                                        aria-label="Delete prompt template"
                                        onClick={(event) => {
                                            event.stopPropagation()
                                            onDelete()
                                        }}
                                        variant={'ghost'}
                                        size="icon-xs"
                                    >
                                        <Trash2Icon />
                                    </ButtonComponent>
                                }
                                disabled={
                                    !tooltipDeviceInfo.shouldUseHoverInteractions
                                }
                                disableHoverablePopup
                                placement={'top'}
                                offset={4}
                                content={'Delete'}
                            />
                        ) : null}
                    </>
                ) : undefined
            }
            onClick={() => onSelect?.(template)}
        />
    )
}
/** The picker row that clears the template's model: it uses the chat's. */
const PROMPT_TEMPLATE_CHAT_MODEL_OPTION: AIChatSelectedModel = {
    id: AI_CHAT_AUTO_MODEL_ID,
    name: 'Chat model',
}

interface PromptTemplateComposerProps {
    editorId: string
    selectedModelValue: string
    /** The saved name, shown until the model lists have loaded. */
    selectedModelName?: string
    onSelectedModelChange: (
        value: string,
        model: AIChatSelectedModel | undefined,
    ) => void
    selectedThinkingLevel: AIThinkingLevel
    onSelectedThinkingLevelChange: (value: AIThinkingLevel) => void
    modelPicker?: AIChatModelPickerSource
    onConfirm: () => void
    onCancel: () => void
    placeholder?: string
    editable?: boolean
    focusWhenReady?: boolean
    content?: JSONContent
    onContentChanged?: (content: JSONContent) => void
    onDraftContentChanged?: (content: JSONContent) => void
    editMode?: 'edit' | 'view'
    isSearchOpen?: boolean
    onSearchToggle?: (isOpen: boolean) => void
    onSearchSelect?: (entity: ContentEntity) => Promise<void> | void
    isTagPickerOpen?: boolean
    onTagPickerToggle?: (isOpen: boolean) => void
    onTagSelect?: (tag: TagEntity) => Promise<void> | void
    hideFooterActions?: boolean
    showModelSelectorWhenFooterHidden?: boolean
}
const PromptTemplateComposer = forwardRef<
    MemexEditorRef,
    PromptTemplateComposerProps
>((props, forwardedRef) => {
    const tooltipDeviceInfo = useSyncExternalStore(
        subscribeToBrowserDeviceInfo,
        getBrowserDeviceInfoSnapshot,
        getDefaultBrowserDeviceInfo,
    )

    const context = useUIContext()
    const globalState = useLogicState(context.globalLogic)
    const isMobile = globalState.isMobile
    const logicInputs2 = {
        editorId: props.editorId,
        content: props.content,
        forwardedRef,
        onContentChanged: props.onContentChanged,
        onDraftContentChanged: props.onDraftContentChanged,
        onConfirm: props.onConfirm,
        onModelPickerOpen: props.modelPicker?.onOpen,
    }
    const { logic, state } = useLogic({
        LogicClass: PromptTemplateComposerLogic,
        deps: {},
        inputs: logicInputs2,
    })
    const {
        editorRef,
        setModelSelectorButtonElement,
        addContextButtonRef,
        setAddTagButtonElement,
        setEditorRef,
    } = logic
    const {
        isModelDropdownOpen,
        isInitialDisplayReady,
        modelSelectorButtonElement,
        addTagButtonElement,
    } = state

    const showActionBar =
        props.editMode === 'edit' && props.hideFooterActions !== true
    const showComposerModelSelector =
        (showActionBar || props.showModelSelectorWhenFooterHidden === true) &&
        props.editable !== false
    const modelsByProvider = props.modelPicker?.modelsByProvider ?? {}
    const selectedModel = Object.values(modelsByProvider)
        .flat()
        .find((model) => model.id === props.selectedModelValue)
    const selectedModelName =
        selectedModel?.name?.trim() || props.selectedModelName?.trim()
    const selectedModelLabel = selectedModelName
        ? formatModelSelectorLabel(selectedModelName)
        : 'Chat model'

    const mentionAction = (
        <>
            <LazyTooltip
                render={<span />}
                disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                disableHoverablePopup
                delay={0}
                placement={'top'}
                offset={4}
                content={<ReferenceActionTooltip />}
            >
                <ButtonComponent
                    ref={addContextButtonRef}
                    disabled={props.editable === false}
                    onClick={() => props.onSearchToggle?.(true)}
                    variant={'ghost'}
                    size="icon-sm"
                >
                    <AtSignIcon className="shrink-0" />
                </ButtonComponent>
            </LazyTooltip>
            {props.editable !== false && props.isSearchOpen ? (
                <Suspense fallback={null}>
                    <InlineReferenceSearchComponent
                        displayContext="overlay-select"
                        editorInstanceId={props.editorId}
                        maxExpandedResultCardHeight="80vh"
                        onSelect={(entity) => {
                            props.onSearchToggle?.(false)
                            void props.onSearchSelect?.(entity)
                        }}
                        onEscape={() => props.onSearchToggle?.(false)}
                    />
                </Suspense>
            ) : null}
        </>
    )

    const tagAction = (
        <>
            <LazyTooltip
                render={<span />}
                disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                disableHoverablePopup
                delay={0}
                placement={'top'}
                offset={4}
                content={
                    'Reference tags to include all content tagged with them'
                }
            >
                <ButtonComponent
                    ref={setAddTagButtonElement}
                    disabled={props.editable === false}
                    onClick={() => props.onTagPickerToggle?.(true)}
                    variant={'ghost'}
                    size="icon-sm"
                >
                    <HashIcon className="shrink-0" />
                </ButtonComponent>
            </LazyTooltip>
            {props.editable !== false && props.isTagPickerOpen ? (
                <Suspense fallback={null}>
                    <InlineTagPickerComponent
                        targetRef={addTagButtonElement}
                        onSelect={(tag) => {
                            props.onTagPickerToggle?.(false)
                            void props.onTagSelect?.(tag)
                        }}
                        onEscape={() => props.onTagPickerToggle?.(false)}
                        placement="left-start"
                        displayContext="editorFooter"
                    />
                </Suspense>
            ) : null}
        </>
    )

    const modelSelector = (
        <div className={cn('flex items-center', undefined)}>
            <ButtonComponent
                aria-label={'Select prompt template model'}
                ref={setModelSelectorButtonElement}
                aria-haspopup={'menu'}
                aria-expanded={isModelDropdownOpen}
                onClick={() => logic.setModelDropdownOpen(!isModelDropdownOpen)}
                size={'sm'}
                className={cn('max-w-35 min-w-0', undefined)}
                variant={'secondary'}
            >
                <span
                    className={cn(
                        'block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-foreground pointer-events-none',
                        undefined,
                    )}
                >
                    {selectedModelLabel}
                </span>
            </ButtonComponent>
            {isModelDropdownOpen ? (
                <AIChatModelSelectorDropdown
                    targetRef={modelSelectorButtonElement}
                    onClose={() => logic.setModelDropdownOpen(false)}
                    providers={props.modelPicker?.providers ?? []}
                    modelsByProvider={modelsByProvider}
                    defaultOption={PROMPT_TEMPLATE_CHAT_MODEL_OPTION}
                    favoriteModelIds={props.modelPicker?.favoriteModelIds}
                    onToggleFavoriteModel={
                        props.modelPicker?.onToggleFavoriteModel
                    }
                    onRefreshModels={props.modelPicker?.onRefreshModels}
                    isRefreshingModels={props.modelPicker?.isRefreshingModels}
                    modelLoadError={props.modelPicker?.modelLoadError}
                    onReconnectProvider={props.modelPicker?.onReconnectProvider}
                    selectedModelValue={props.selectedModelValue}
                    selectedThinkingLevel={props.selectedThinkingLevel}
                    onSelectedModelChange={(value) =>
                        props.onSelectedModelChange(
                            value,
                            Object.values(modelsByProvider)
                                .flat()
                                .find((model) => model.id === value),
                        )
                    }
                    onSelectedThinkingLevelChange={
                        props.onSelectedThinkingLevelChange
                    }
                    portalContainer={context.shadowRoot}
                />
            ) : null}
        </div>
    )

    return (
        <UnifiedComposer
            mode="chat-thread-composer"
            editMode={props.editMode}
            isMobile={isMobile}
            minHeight={UNIFIED_CHAT_THREAD_COMPOSER_MIN_HEIGHT}
            onInactiveBodyMouseDown={() =>
                editorRef.current?.focusWithoutHostScroll(true)
            }
            onActivationMouseDown={() =>
                editorRef.current?.focusWithoutHostScroll(true)
            }
            mentionAction={showActionBar ? mentionAction : undefined}
            tagAction={showActionBar ? tagAction : undefined}
            modelSelector={
                showComposerModelSelector ? modelSelector : undefined
            }
            isInitialDisplayReady={isInitialDisplayReady}
        >
            <MemexEditor
                ref={setEditorRef}
                editorId={props.editorId}
                content={props.content}
                editable={props.editable}
                focusWhenReady={props.focusWhenReady}
                context="agent-chat"
                placeholder={props.placeholder}
                showPlaceholderWhenReadOnly
                onContentChanged={logic.handleContentChanged}
                onConfirm={logic.handleConfirm}
                onCancel={props.onCancel}
                onInitialDisplayReady={logic.setInitialDisplayReady}
            />
        </UnifiedComposer>
    )
})

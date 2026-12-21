import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Card } from '@/features/core/ui/coss/card'
import { Switch } from '@/features/core/ui/coss/switch'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    AutoTaggingEmptyPlaceholder,
    AutoTagBackfillQueuePanel,
} from './backfill'

import type { ComponentType, FC } from 'react'

import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import { SourceIcon } from '@/features/icons/source-icon'
import { RulesDesigner } from '@/features/core/ui/components/rules-designer'

import { TagPickerPillList } from '@/features/core/ui/components/tag-picker-pill-list'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import {
    Menu,
    MenuGroup,
    MenuGroupLabel,
    MenuItem,
    MenuPopup,
    MenuShortcut,
} from '@/features/core/ui/components/responsive-menu'
import {
    Select,
    SelectItem,
    SelectPopup,
    SelectTrigger,
    SelectValue,
} from '@/features/core/ui/components/responsive-select'
import {
    getTaskPreferenceModelSelectionValue,
    listProviderRuntimeModelOptions,
} from '@app/common/features/ai-runtime/model-catalog'
import type {
    AutoTaggingRuleEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import {
    AUTO_TAGGING_RULE_KINDS,
    getExistingAddTagIds,
    getAutoTaggingRuleText,
    AutoTaggingManagerLogic,
    TagSelectorLogic,
} from './logic'
import { AutoTaggingRuleList } from './rule-list'
export { AutoTaggingRuleList }
import { ReadOnlyTagList } from './read-only-rule-conditions'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    ConfirmationDialog,
    ConfirmationDialogView,
} from '@/features/core/ui/components/confirmation-dialog'
import {
    CheckIcon,
    ChevronLeftIcon,
    CircleHelpIcon,
    CircleXIcon,
    ClockIcon,
    PlusIcon,
    XIcon,
} from '@/features/icons'

type TagSelectorProps = {
    tags: TagEntity[]
    selectedTagIds: string[]
    triggerLabel: string
    onSelectTag: (tag: TagEntity) => void
    onRemoveTag: (tagId: string) => void
    renderTagPicker: AutoTaggingTagPickerRenderer
    vertical?: boolean
}

export type AutoTaggingTagPickerRenderer = ComponentType<{
    displayContext: 'searchFilters'
    noPopout: true
    autoFocusSearch: true
    allowAutoTagRuleActions: false
    surfacePadding: string
    selectedTagIds: string[]
    tagEntities: Record<string, TagEntity>
    onSelect: (tag: TagEntity) => void
    onEscape: () => void
}>

function formatRuleLastUpdated(value: AutoTaggingRuleEntity['updated_at']) {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) {
        return null
    }

    return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
    }).format(date)
}

const TagSelector: FC<TagSelectorProps> = ({
    tags,
    selectedTagIds,
    triggerLabel,
    onSelectTag,
    onRemoveTag,
    renderTagPicker: TagPickerRenderer,
    vertical = false,
}) => {
    const logicInputs1 = { onRemoveTag }
    const { logic, state } = useLogic({
        LogicClass: TagSelectorLogic,
        deps: {},
        inputs: logicInputs1,
    })
    const selectedTags = selectedTagIds
        .map((tagId) => tags.find((tag) => tag.id === tagId))
        .filter((tag): tag is TagEntity => tag != null)

    const popoverOverlay1 = useOverlay({
        kind: 'popover',
        isOpen: Boolean(state.isPickerOpen && state.pickerTarget),
        onClose: logic.closePicker,
        targetRef: state.pickerTarget,
        placement: 'bottom-start',
    })
    return (
        <div
            data-feature-part={'TagSelectorRoot'}
            className={cn(
                'min-w-0 flex flex-col gap-2',
                vertical ? cn('', '', '', '') : cn(),
            )}
        >
            <TagPickerPillList
                tags={selectedTags}
                triggerLabel={triggerLabel}
                triggerIcon={PlusIcon}
                showTrigger
                triggerPosition="start"
                hoveringTagId={state.hoveringTagId}
                onTagMouseEnter={logic.setHoveringTagId}
                onTagMouseLeave={logic.clearHoveringTagId}
                onTagClick={(tagId, event) =>
                    logic.togglePickerFromTag(tagId, {
                        currentTarget: event.currentTarget as HTMLElement,
                    })
                }
                onTagRemoveClick={logic.removeTagFromPicker}
                onTriggerClick={logic.togglePickerFromTrigger}
            />
            {state.isPickerOpen && state.pickerTarget ? (
                <Popover {...popoverOverlay1.rootProps} modal={false}>
                    <PopoverPopup
                        anchor={state.pickerTarget ?? undefined}
                        {...popoverOverlay1.positionProps}
                        portalProps={popoverOverlay1.portalProps}
                        {...popoverOverlay1.popupProps}
                        {...popoverOverlay1.focusProps}
                        className="w-70 overflow-hidden"
                    >
                        <TagPickerRenderer
                            displayContext="searchFilters"
                            noPopout
                            autoFocusSearch
                            allowAutoTagRuleActions={false}
                            surfacePadding="8px"
                            selectedTagIds={selectedTagIds}
                            tagEntities={Object.fromEntries(
                                tags.map((tag) => [tag.id, tag]),
                            )}
                            onSelect={onSelectTag}
                            onEscape={logic.closePicker}
                        />
                    </PopoverPopup>
                </Popover>
            ) : null}
        </div>
    )
}

export const AutoTaggingManagerOverlay: FC<{
    isOpen: boolean
    inline?: boolean
    initialCreateRule?: boolean
    initialRuleId?: string | null
    initialAddTagId?: string | null
    renderAsBottomSheet?: boolean
    portalContainer?: Element | DocumentFragment
    renderTagPicker: AutoTaggingTagPickerRenderer
    onClose: () => void
}> = ({
    isOpen,
    inline = false,
    initialCreateRule = false,
    initialRuleId,
    initialAddTagId,
    renderAsBottomSheet = false,
    portalContainer,
    renderTagPicker,
    onClose,
}) => {
    const context = useUIContext()
    const logicInputs3 = {
        ...context,
        isOpen,
        inline,
        initialCreateRule,
        initialRuleId,
        initialAddTagId,
        onClose,
    }
    const { logic, state } = useLogic({
        LogicClass: AutoTaggingManagerLogic,
        deps: {
            browserWindow: window,
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: logicInputs3,
    })
    // Destructured so the compiler does not type the object as a ref.
    const { setModelSelectElement } = logic
    const autoTaggingState = useLogicState(
        context.globalLogic.plugins.autoTagging,
    )
    const rulesById = autoTaggingState.rulesById
    const saveMenuReference = logic.getSaveMenuReference(
        state.saveMenuReferenceRect,
    )

    const popoverOverlay2 = useResponsiveOverlay({
        kind: 'menu',
        isOpen: Boolean(saveMenuReference),
        onClose: logic.closeSaveMenu,
        virtualReference: saveMenuReference,
        placement: 'bottom-end',
        offset: 8,
    })
    const modelSelectOverlay = useResponsiveOverlay({
        kind: 'select',
        isOpen: state.isModelSelectOpen,
        onClose: logic.closeModelSelect,
        targetRef: state.modelSelectElement,
    })
    const settingsState = useLogicState(context.globalLogic.plugins.settings)
    // Auto-tagging runs only on subscription accounts.
    const subscriptionConnections = (
        settingsState.settings?.aiChat.config.aiProviderConnections ?? []
    ).filter((connection) => connection.authMode === 'subscription')
    const modelOptions = listProviderRuntimeModelOptions({
        connections: subscriptionConnections,
        cachedConnections:
            settingsState.settings?.aiChat.config.providerRuntime.connections ??
            {},
    }).sort((left, right) => left.modelName.localeCompare(right.modelName))
    const selectedModelValue = getTaskPreferenceModelSelectionValue(
        state.autoTaggingModelPreference,
        subscriptionConnections,
    )
    const dialogOverlay2 = useOverlay({
        kind: 'dialog',
        isOpen: isOpen && !(renderAsBottomSheet && portalContainer != null),
        onClose: onClose,
        shouldClose: logic.requestClose,
        documentSurface: context.shadowRoot != null ? 'injected' : 'owned',
    })
    if (!isOpen) {
        return null
    }
    const rules = logic.getRules(rulesById)

    // The sheet and the dialog are the card already.
    const Surface = inline ? Card : 'div'
    const surface = (
        <Surface
            data-feature-part={'Surface'}
            className="flex flex-col min-h-0 overflow-hidden"
        >
            {state.errorMessage ? (
                <Alert variant="error" className="mx-4 mt-4 w-auto">
                    <CircleXIcon aria-hidden="true" />
                    <AlertDescription>{state.errorMessage}</AlertDescription>
                </Alert>
            ) : null}
            {state.supportError ? (
                <Alert variant="error" className="mx-4 mt-4 w-auto">
                    <CircleXIcon aria-hidden="true" />
                    <AlertDescription>
                        Could not open support chat: {state.supportError}
                    </AlertDescription>
                </Alert>
            ) : null}
            <div
                data-feature-part={'Header'}
                className="shrink-0 flex items-center justify-between gap-2 py-4 px-6"
            >
                {state.mode === 'list' ? (
                    <div
                        data-feature-part={'TitleWithHelp'}
                        className="min-w-0 flex items-center gap-2"
                    >
                        <h2
                            data-feature-part={'Title'}
                            className="m-0 font-heading text-xl leading-none font-bold"
                        >
                            Auto-Tagging rules
                        </h2>
                        <LazyTooltip
                            render={<span className="inline-flex" />}
                            side={
                                'bottom'.split('-')[0] as
                                    | 'top'
                                    | 'bottom'
                                    | 'left'
                                    | 'right'
                            }
                            content={
                                <div
                                    data-feature-part={'AutoTaggingHelpTooltip'}
                                    className="max-w-80"
                                >
                                    Auto-tags automatically associate tags with
                                    anything you save. Create custom rules with
                                    keyword matching, content type matching, or
                                    AI fuzzy prompt matching. Saved rules apply
                                    to future saves, and you can optionally
                                    backfill them across content you have
                                    already saved.
                                </div>
                            }
                        >
                            <Button
                                type={'button'}
                                aria-label={'How auto-tagging rules work'}
                                data-feature-part={'HelpIconButton'}
                                className="w-6 h-6 inline-flex items-center justify-center flex-none"
                                variant="ghost"
                                size="xs"
                            >
                                <CircleHelpIcon
                                    size="16px"
                                    className="shrink-0"
                                />
                            </Button>
                        </LazyTooltip>
                    </div>
                ) : (
                    <div
                        data-feature-part={'HeaderRuleIdentity'}
                        className="flex min-w-0 flex-1 items-center gap-3"
                    >
                        <Button
                            aria-label="Back to rules"
                            onClick={logic.goBack}
                            variant="ghost"
                            size="icon-sm"
                        >
                            <ChevronLeftIcon className="shrink-0" />
                        </Button>
                        <h2 className="m-0 truncate py-1 font-heading text-xl leading-tight font-bold">
                            {state.isCreatingRule ? 'Add ' : 'Edit '}
                            {renderAsBottomSheet ? 'Rule' : 'Auto Tagging Rule'}
                        </h2>
                    </div>
                )}
                <div
                    data-feature-part={'HeaderActions'}
                    className="flex items-center gap-2"
                >
                    {state.mode === 'list' ? (
                        <>
                            <Button
                                onClick={logic.openBackfillQueue}
                                aria-label="Queue"
                                variant="ghost"
                                size={renderAsBottomSheet ? 'icon-sm' : 'sm'}
                            >
                                <ClockIcon className="shrink-0" />
                                {!renderAsBottomSheet && 'Queue'}
                            </Button>
                            <Button
                                onClick={logic.startCreatingRuleFromButton}
                                aria-label="New"
                                variant="outline"
                                size={renderAsBottomSheet ? 'icon-sm' : 'sm'}
                            >
                                <PlusIcon className="shrink-0" />
                                {!renderAsBottomSheet && 'New'}
                            </Button>
                        </>
                    ) : (
                        <>
                            <Button
                                onClick={logic.openSupportChat}
                                loading={state.supportState === 'running'}
                                aria-label="Need help"
                                variant="ghost"
                                size={renderAsBottomSheet ? 'icon-sm' : 'sm'}
                            >
                                <CircleHelpIcon className="shrink-0" />
                                {!renderAsBottomSheet && 'Need help'}
                            </Button>
                            {state.editingRuleId ? (
                                <Button
                                    disabled={state.saveState === 'running'}
                                    onClick={() =>
                                        void logic.confirmDeleteCurrentRule()
                                    }
                                    variant="destructive-outline"
                                    size="sm"
                                >
                                    Delete
                                </Button>
                            ) : null}
                            <LazyTooltip
                                render={<span className="inline-flex" />}
                                side="bottom"
                                content={
                                    getExistingAddTagIds(state).length === 0
                                        ? 'Select at least one tag to save this rule'
                                        : null
                                }
                            >
                                <Button
                                    disabled={
                                        state.saveState === 'running' ||
                                        getExistingAddTagIds(state).length === 0
                                    }
                                    onClick={(event) =>
                                        logic.openSaveMenuFromButton({
                                            currentTarget:
                                                event.currentTarget as HTMLButtonElement,
                                        })
                                    }
                                    variant="default"
                                    size="sm"
                                >
                                    <CheckIcon className="shrink-0" />
                                    {state.saveState === 'running'
                                        ? 'Saving'
                                        : 'Save'}
                                </Button>
                            </LazyTooltip>
                        </>
                    )}
                    {!renderAsBottomSheet && (
                        <Button
                            aria-label="Close auto-tagging"
                            onClick={logic.close}
                            variant="ghost"
                            size="icon-sm"
                        >
                            <XIcon className="shrink-0" />
                        </Button>
                    )}
                </div>
            </div>
            {saveMenuReference ? (
                <Menu {...popoverOverlay2.rootProps} modal={false}>
                    <MenuPopup
                        anchor={saveMenuReference ?? undefined}
                        {...popoverOverlay2.positionProps}
                        portalProps={popoverOverlay2.portalProps}
                        {...popoverOverlay2.popupProps}
                        {...popoverOverlay2.focusProps}
                        {...popoverOverlay2.menuPopupProps}
                        className="w-max"
                    >
                        <MenuGroup>
                            <MenuGroupLabel>Apply Rule to...</MenuGroupLabel>
                            {logic.getSaveMenuItems(state).map((item) => (
                                <MenuItem
                                    key={item.id}
                                    disabled={item.disabled}
                                    onClick={item.onClick}
                                >
                                    <SourceIcon icon={item.icon} />
                                    {item.label}
                                    {item.id === 'full-library' ? (
                                        <MenuShortcut>
                                            {state.fullLibraryScanCountState ===
                                            'loading' ? (
                                                <Spinner aria-label="Counting library items" />
                                            ) : state.fullLibraryScanCountState ===
                                              'ready' ? (
                                                logic.getFullLibraryScanLabel(
                                                    state,
                                                )
                                            ) : null}
                                        </MenuShortcut>
                                    ) : null}
                                </MenuItem>
                            ))}
                        </MenuGroup>
                    </MenuPopup>
                </Menu>
            ) : null}
            {state.mode === 'list' ? (
                <>
                    {rules.length > 0 ? (
                        <AutoTaggingRuleList
                            rules={rules}
                            tags={state.tags}
                            onEditRule={logic.editRule}
                            enabledOverrides={state.enabledOverrides}
                            onToggleEnabled={logic.setRuleEnabled}
                        />
                    ) : (
                        <AutoTaggingEmptyPlaceholder
                            onAddAutoTag={logic.startCreatingRuleFromButton}
                        />
                    )}
                </>
            ) : (
                <div
                    data-feature-part={'Body'}
                    className="flex-auto min-h-0 overflow-auto flex flex-col"
                >
                    <div
                        data-feature-part={'EditorGrid'}
                        className="flex flex-col gap-4 px-6 pb-6"
                    >
                        <div className="flex flex-col gap-2">
                            <div className="text-base font-semibold text-foreground">
                                Select Tags
                            </div>
                            <TagSelector
                                tags={state.tags}
                                selectedTagIds={state.addTagIds}
                                triggerLabel="Add tag"
                                onSelectTag={logic.selectAddTag}
                                onRemoveTag={logic.toggleAddTag}
                                renderTagPicker={renderTagPicker}
                            />
                        </div>
                        <RulesDesigner
                            title="Set Rules"
                            emptyLabel="No conditions"
                            value={state.rulesExpression}
                            kinds={AUTO_TAGGING_RULE_KINDS}
                            tags={state.tags}
                            onChange={logic.setRulesExpression}
                            onTextErrorChange={logic.setRulesTextError}
                            canUseKind={logic.canUseRuleKind}
                        />
                    </div>
                </div>
            )}
        </Surface>
    )

    return (
        <>
            {inline ? (
                surface
            ) : renderAsBottomSheet && portalContainer != null ? (
                <MobileBottomSheetPortal
                    portalContainer={portalContainer}
                    ariaLabel="Auto-tagging rules"
                    contentVariant="content"
                    bodyPadding="none"
                    panelHeight="90vh"
                    panelTestId="auto-tagging-mobile-sheet"
                    onClose={logic.close}
                >
                    {surface}
                </MobileBottomSheetPortal>
            ) : (
                <Dialog
                    {...dialogOverlay2.rootProps}
                    {...dialogOverlay2.modalProps}
                >
                    <DialogPopup
                        portalProps={dialogOverlay2.portalProps}
                        {...dialogOverlay2.popupProps}
                        {...dialogOverlay2.focusProps}
                        showCloseButton={false}
                        aria-label={'Auto-tagging rules'}
                        className="max-w-2xl"
                    >
                        {surface}
                    </DialogPopup>
                </Dialog>
            )}
            <AutoTagBackfillQueuePanel
                isOpen={state.isBackfillQueueOpen}
                onClose={logic.closeBackfillQueue}
                onAddAutoTag={logic.closeQueueAndStartCreatingRule}
            />
            <ConfirmationDialog logic={logic.plugins.confirmation} />
            <ConfirmationDialogView
                open={state.isAiBackfillConfirmOpen}
                title={logic.getAiBackfillConfirmTitle(state)}
                description="This action will use your AI tokens with"
                confirmLabel="Apply to full library"
                pending={state.fullLibraryApplyState === 'running'}
                pendingLabel="Applying…"
                onConfirm={logic.confirmAiBackfill}
                onCancel={logic.cancelAiBackfill}
            >
                <Select
                    {...modelSelectOverlay.rootProps}
                    {...modelSelectOverlay.modalProps}
                    items={modelOptions.map((option) => ({
                        label: option.modelName,
                        value: option.value,
                    }))}
                    value={selectedModelValue}
                    disabled={
                        modelOptions.length === 0 ||
                        state.modelPreferenceState === 'running'
                    }
                    onOpenChange={(open, details) =>
                        logic.handleModelSelectOpenChange(
                            open,
                            details,
                            modelSelectOverlay.rootProps,
                        )
                    }
                    onValueChange={logic.selectAutoTaggingModel}
                >
                    <SelectTrigger
                        aria-label="Auto-tagging model"
                        ref={setModelSelectElement}
                    >
                        <SelectValue
                            placeholder={
                                modelOptions.length > 0
                                    ? 'Select a model'
                                    : 'No models available'
                            }
                        />
                    </SelectTrigger>
                    <SelectPopup
                        {...modelSelectOverlay.positionProps}
                        portalProps={modelSelectOverlay.portalProps}
                        {...modelSelectOverlay.popupProps}
                        {...modelSelectOverlay.focusProps}
                        alignItemWithTrigger={false}
                    >
                        {modelOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                                {option.modelName}
                            </SelectItem>
                        ))}
                    </SelectPopup>
                </Select>
                {state.modelPreferenceError ? (
                    <Alert variant="error">
                        <CircleXIcon aria-hidden="true" />
                        <AlertDescription>
                            {state.modelPreferenceError}
                        </AlertDescription>
                    </Alert>
                ) : null}
            </ConfirmationDialogView>
        </>
    )
}

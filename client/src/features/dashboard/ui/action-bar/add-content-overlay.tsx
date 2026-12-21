import { focusOnMount } from '@/features/core/ui/focus-on-mount'
import type { IconKeys } from '@/features/icons/types'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { TagEntity } from '@app/common/features/page-interactions/types'
import { Textarea } from '@/features/core/ui/coss/textarea'
import {
    Card,
    CardHeader,
    CardPanel,
    CardAction,
} from '@/features/core/ui/coss/card'
import { CardTitle } from '@/features/core/ui/coss/card'
import { Button } from '@/features/core/ui/coss/button'
import Icon from '@/features/icons/icon'
import { SupportedContentIcons } from '@/features/core/ui/components/supported-content-pills'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import { TagPickerPillList } from '@/features/core/ui/components/tag-picker-pill-list'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
import { TagPicker } from '@/features/tag-picker/ui'
import { useUIContext } from '@/ui-scripts/context-provider'
import { AddContentTagSelectorLogic } from './add-content-tag-selector-logic'
import type { DashboardActionBarLogic } from '../../action-bar/logic'
import { DashboardAddContentPanelLogic } from './dashboard-add-content-panel-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { PlusIcon, XIcon } from '@/features/icons'

const ADD_CONTENT_DESKTOP_SAVE_TARGETS: Array<{
    label: string
    icon: IconKeys
}> = [
    {
        label: 'Apple',
        icon: 'apple',
    },
    {
        label: 'Google Play',
        icon: 'playStoreMonochrome',
    },
    {
        label: 'Claude',
        icon: 'claude',
    },
    {
        label: 'Obsidian',
        icon: 'obsidianMonochrome',
    },
]

export const DashboardAddContentOverlay = (props: {
    isMobile: boolean
    logic: DashboardActionBarLogic
    state: DashboardActionBarLogic['state']
}) => {
    const dialogOverlay3 = useOverlay({
        kind: 'dialog',
        isOpen: props.state.isAddContentOpen && !props.isMobile,
        onClose: props.logic.closeAddContent,
        portalToDocumentBody: true,
        shouldClose: props.logic.confirmCloseAddContent,
        zIndex: 1400,
    })

    const mobilePortalContainer =
        typeof document === 'undefined' ? null : document.body
    const addContentPanel = (
        <DashboardAddContentPanel
            isMobile={props.isMobile}
            logic={props.logic}
            state={props.state}
        />
    )
    return (
        <>
            <ConfirmationDialog logic={props.logic.plugins.confirmation} />
            {props.state.isAddContentOpen &&
                (props.isMobile && mobilePortalContainer ? (
                    <MobileBottomSheetPortal
                        portalContainer={mobilePortalContainer}
                        ariaLabel="Add content"
                        panelHeight="90vh"
                        contentVariant="content"
                        bodyPadding="none"
                        shouldClose={props.logic.confirmCloseAddContent}
                        onClose={props.logic.closeAddContent}
                    >
                        {addContentPanel}
                    </MobileBottomSheetPortal>
                ) : !props.isMobile ? (
                    <Dialog
                        {...dialogOverlay3.rootProps}
                        {...dialogOverlay3.modalProps}
                    >
                        <DialogPopup
                            portalProps={dialogOverlay3.portalProps}
                            {...dialogOverlay3.popupProps}
                            {...dialogOverlay3.focusProps}
                            aria-label={'Add content'}
                            showCloseButton={false}
                            bottomStickOnMobile={false}
                            className="w-full max-w-2xl"
                        >
                            {addContentPanel}
                        </DialogPopup>
                    </Dialog>
                ) : null)}
        </>
    )
}
const DashboardAddContentPanel = (props: {
    isMobile: boolean
    logic: DashboardActionBarLogic
    state: DashboardActionBarLogic['state']
}) => {
    const context = useUIContext()
    const tagsState = useLogicState(context.globalLogic.plugins.tags)
    const tagEntities = tagsState.tagEntities
    const { state: panelState } = useLogic({
        LogicClass: DashboardAddContentPanelLogic,
        deps: {},
        inputs: { isMobile: props.isMobile },
    })
    const { shouldAutoFocusTextArea } = panelState
    const isAddContentDirty =
        props.state.addContentText.trim().length > 0 ||
        props.state.addContentSelectedTagIds.length > 0
    return (
        <div
            aria-labelledby="dashboard-add-content-title"
            className={cn(
                'relative flex w-full max-w-2xl flex-col',
                !props.isMobile && 'max-h-dvh',
            )}
        >
            <ScrollArea className={'flex flex-col'}>
                <div className={'flex flex-col'}>
                    <CardHeader>
                        <CardTitle id="dashboard-add-content-title">
                            Add content
                        </CardTitle>
                        <CardAction>
                            <div className="flex items-center gap-2">
                                {isAddContentDirty && !props.isMobile ? (
                                    <LazyTooltip
                                        render={
                                            <Button
                                                onClick={
                                                    props.logic
                                                        .requestCloseAddContent
                                                }
                                                variant={'ghost'}
                                                size="icon-sm"
                                                aria-label="Cancel"
                                            >
                                                {<XIcon className="shrink-0" />}
                                            </Button>
                                        }
                                        side="top"
                                        align="center"
                                        sideOffset={4}
                                        content={'Cancel'}
                                    />
                                ) : null}
                                <Button
                                    onClick={props.logic.importAddContentUrls}
                                    variant={'default'}
                                    size="sm"
                                    aria-label="Import URLs"
                                    disabled={
                                        !props.state.addContentText.trim()
                                    }
                                >
                                    {'Import'}
                                </Button>
                            </div>
                        </CardAction>
                    </CardHeader>
                    <CardPanel>
                        <div className="flex flex-col gap-4">
                            {props.isMobile ? (
                                <p
                                    className={
                                        '-mt-10 mb-3 text-muted-foreground'
                                    }
                                >
                                    {
                                        'Forward to Memex via browsers & apps or...'
                                    }
                                </p>
                            ) : (
                                <div
                                    className={cn(
                                        cn('mb-3', 'flex items-center gap-2'),
                                        'text-muted-foreground',
                                    )}
                                >
                                    <span>You can also save via </span>
                                    <span
                                        aria-label="Apple, Google Play, Claude, Obsidian"
                                        className={
                                            'inline-flex items-center gap-2.5'
                                        }
                                    >
                                        {ADD_CONTENT_DESKTOP_SAVE_TARGETS.map(
                                            (target) => (
                                                <Icon
                                                    key={target.label}
                                                    icon={target.icon}
                                                    size="18px"
                                                    className="p-0"
                                                />
                                            ),
                                        )}
                                    </span>
                                </div>
                            )}
                            <Textarea
                                ref={
                                    shouldAutoFocusTextArea
                                        ? focusOnMount
                                        : undefined
                                }
                                value={props.state.addContentText}
                                placeholder="Add one or many links (separate by comma or new line)"
                                className={'min-h-24 sm:min-h-44'}
                                onChange={(event) =>
                                    props.logic.setAddContentText(
                                        event.target.value,
                                    )
                                }
                                aria-label="URLs to import"
                            />
                            <div
                                className={
                                    'flex min-w-0 flex-col items-start gap-2 sm:flex-row'
                                }
                            >
                                <div
                                    className={cn(
                                        'whitespace-nowrap',
                                        'text-muted-foreground',
                                    )}
                                >
                                    Assign tags
                                </div>
                                <AddContentTagSelector
                                    isMobile={props.isMobile}
                                    tagEntities={tagEntities}
                                    selectedTagIds={
                                        props.state.addContentSelectedTagIds
                                    }
                                    onSelectTag={
                                        props.logic.selectAddContentTag
                                    }
                                    onRemoveTag={
                                        props.logic.removeAddContentTag
                                    }
                                />
                            </div>
                            <h3
                                className={cn(
                                    'mt-4 mb-2',
                                    'text-muted-foreground',
                                )}
                            >
                                Supports
                            </h3>
                            <SupportedContentIcons />
                        </div>
                    </CardPanel>
                </div>
            </ScrollArea>
        </div>
    )
}
const AddContentTagSelector = (props: {
    isMobile: boolean
    tagEntities: Record<string, TagEntity>
    selectedTagIds: string[]
    onSelectTag: (tag: TagEntity) => void
    onRemoveTag: (tagId: string) => void
}) => {
    const { logic, state } = useLogic({
        LogicClass: AddContentTagSelectorLogic,
        deps: {},
        inputs: { onSelectTag: props.onSelectTag },
    })
    const { isPickerOpen, hoveringTagId, selectedTagEntitiesById } = state
    const dialogOverlay4 = useOverlay({
        kind: 'dialog',
        isOpen: isPickerOpen && !props.isMobile,
        onClose: logic.closePicker,
        portalToDocumentBody: true,
        zIndex: 1500,
    })

    const selectedTags = props.selectedTagIds
        .map(
            (tagId) =>
                props.tagEntities[tagId] ?? selectedTagEntitiesById[tagId],
        )
        .filter((tag): tag is TagEntity => tag != null)
    const tagPicker = (
        <TagPicker
            displayContext="searchFilters"
            noPopout
            fullscreen
            fullscreenTitle="Add tags"
            fullscreenHeaderMode="rightClose"
            hideFullscreenHeader={props.isMobile}
            autoFocusSearch
            allowAutoTagRuleActions={false}
            selectedTagIds={props.selectedTagIds}
            tagEntities={props.tagEntities}
            showListModeToggle
            onSelect={logic.selectTag}
            onEscape={logic.closePicker}
        />
    )
    return (
        <div className={'min-w-0 flex-auto'}>
            <TagPickerPillList
                tags={selectedTags}
                triggerLabel="Select Tags"
                triggerIcon={PlusIcon}
                showTrigger
                triggerPosition="start"
                hoveringTagId={hoveringTagId}
                onTagMouseEnter={logic.setHoveringTagId}
                onTagMouseLeave={() => logic.setHoveringTagId(null)}
                onTagClick={(_tagId, event) => {
                    event.stopPropagation()
                    logic.openPicker()
                }}
                onTagRemoveClick={(tagId, event) => {
                    event.stopPropagation()
                    props.onRemoveTag(tagId)
                }}
                onTriggerClick={(event) => {
                    event.stopPropagation()
                    logic.openPicker()
                }}
            />
            {isPickerOpen && props.isMobile ? (
                <MobileBottomSheetPortal
                    portalContainer={document.body}
                    ariaLabel="Assign tags to imported content"
                    panelHeight="74vh"
                    contentVariant="content"
                    bodyPadding="none"
                    // The picker's list scrolls. A scrolling sheet would let it render every tag.
                    scrollable={false}
                    onClose={logic.closePicker}
                >
                    {tagPicker}
                </MobileBottomSheetPortal>
            ) : isPickerOpen ? (
                <Dialog
                    {...dialogOverlay4.rootProps}
                    {...dialogOverlay4.modalProps}
                >
                    <DialogPopup
                        portalProps={dialogOverlay4.portalProps}
                        {...dialogOverlay4.popupProps}
                        {...dialogOverlay4.focusProps}
                        aria-label={'Assign tags to imported content'}
                        showCloseButton={false}
                        bottomStickOnMobile={true}
                        className="w-fit max-w-none"
                    >
                        <div
                            className={
                                'w-130 max-w-full h-180 max-h-full flex min-h-0 overflow-hidden rounded-2xl max-sm:rounded-none max-md:w-screen max-md:h-dvh'
                            }
                        >
                            {tagPicker}
                        </div>
                    </DialogPopup>
                </Dialog>
            ) : null}
        </div>
    )
}

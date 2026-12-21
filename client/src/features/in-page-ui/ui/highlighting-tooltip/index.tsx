import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { Toolbar } from '@/features/core/ui/coss/toolbar'
import { SelectionPortal } from './selection-portal'

import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import {
    Menu,
    MenuPopup,
    MenuItem,
    MenuShortcut,
} from '@/features/core/ui/components/responsive-menu'
import { KeyDisplay } from '@/features/core/ui/components/key-display'
import { KeyDisplayLogic } from '@/features/core/ui/components/key-display/logic'
import { useFrontendApp } from '@/features/core/ui/frontend-app-context'
import {
    OverlayPortal,
    useOverlay,
} from '@/features/core/ui/components/overlay'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { Separator } from '@/features/core/ui/coss/separator'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { BaseGlobalUILogicType } from '@/ui-scripts/types'
import type { SelectorEntity } from '@app/common/features/page-interactions/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    DEFAULT_HIGHLIGHT_COLORS,
    SETTINGS_CONFIG,
    type ShortcutActionId,
} from '@app/common/features/users/types'
import { HighlightColorPicker } from './highlight-color-picker'
import { HighlightingTooltipLogic } from './logic'

import { resolveCurrentContentEntity } from './contracts'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { EllipsisIcon, Trash2Icon } from '@/features/icons'

export { getHighlightingTooltipPlacement } from './positioning'

export interface Props {
    portalRoot?: HTMLElement
    ownerDocument?: Document
    ownerWindow?: Window
}

export const HighlightingTooltip = (props: Props) => {
    const context = useUIContext<BaseGlobalUILogicType>()
    const { logic, state } = useLogic({
        LogicClass: HighlightingTooltipLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: {
            events: context.events,
            uiCapabilities: context.uiCapabilities,
            shadowRoot: context.shadowRoot,
            ownerDocument: props.ownerDocument,
            ownerWindow: props.ownerWindow,
            portalRoot: props.portalRoot,
        },
    })

    const settingsPlugin = context.globalLogic.plugins.settings
    const settingsState = useLogicState(settingsPlugin)
    const globalState = useLogicState(context.globalLogic)
    const inpageUiSettings = settingsState.settings?.inpageUi
    const highlightColorsSetting = settingsState.settings?.highlightColors
    const shortcutActions =
        settingsState.settings?.shortcuts.actions ??
        SETTINGS_CONFIG.shortcuts.actions
    const clickedSelectorId = state.clickedSelectorId
    const clickedEntity = clickedSelectorId
        ? globalState.contentEntities[clickedSelectorId]
        : undefined
    const currentContentEntityUrl =
        resolveCurrentContentEntity(globalState)?.url
    const pageReadyForStorageOps = globalState.pageReadyForStorageOps
    const clickedSelector =
        clickedEntity?.type === 'selector'
            ? (clickedEntity as SelectorEntity)
            : null
    const isDrawingSelector = clickedSelector?.selector_type === 'drawing'
    const isPendingPdfImageSelection = !!state.pendingPdfImageSelectionId
    const currentPageUrl = currentContentEntityUrl ?? state.tooltipPageUrl
    const highlightTooltipSetting =
        inpageUiSettings?.find((item) => item.id === 'highlightTooltip') ??
        SETTINGS_CONFIG.inpageUi.find((item) => item.id === 'highlightTooltip')

    const isAutoHighlightActive = state.isAutoHighlightActive === true
    const isCurrentPageBlocked =
        highlightTooltipSetting?.config?.blocklist?.some((blocklistItem) =>
            currentPageUrl.includes(blocklistItem),
        ) ?? false
    const shouldShowTooltip =
        !isAutoHighlightActive &&
        state.isOpen &&
        pageReadyForStorageOps === true &&
        !isCurrentPageBlocked &&
        state.selectionRange &&
        !state.isDisabledForSession &&
        highlightTooltipSetting?.config?.enabled
    const tooltipOverlay = useOverlay({
        isOpen: !!shouldShowTooltip,
        portalContainer: props.portalRoot,
        documentSurface: 'injected',
        zIndex: 10000,
        closeOnClickOutside: false,
        closeOnFocusOut: false,
        disableOverlayRegistration: true,
        onSurfaceElementChange: logic.setTooltipContainerRef,
    })
    const undoOverlay = useOverlay({
        isOpen: state.isUndoTooltipVisible,
        portalContainer: props.portalRoot,
        documentSurface: 'injected',
        zIndex: 10001,
        closeOnClickOutside: false,
        closeOnFocusOut: false,
        disableOverlayRegistration: true,
        onSurfaceElementChange: logic.setUndoTooltipContainerRef,
    })
    const { setPopupElement: setTooltipPopupElement } = tooltipOverlay.logic
    const { setMoreButtonRef } = logic
    const {
        setPopupElement: setUndoPopupElement,
        stopMouseDownPropagation: stopUndoMouseDownPropagation,
    } = undoOverlay.logic
    const clickedSelectorColorId =
        (clickedSelector as { color?: number })?.color ?? null

    const defaultColorId =
        state.pendingPdfImageSelectionColor ??
        clickedSelectorColorId ??
        highlightColorsSetting?.localConfig.defaultColor ??
        1
    const colors =
        highlightColorsSetting?.config.colors ?? DEFAULT_HIGHLIGHT_COLORS
    const colorsArray = Array.isArray(colors)
        ? colors
        : Object.values(
              colors as Record<
                  number,
                  { id: string; label: string; value: string }
              >,
          )
    const isExistingHighlight = !!state.clickedSelectorId
    const canDeleteClickedSelector =
        isExistingHighlight && state.canDeleteClickedSelector
    const getActionTooltip = (shortcutId: ShortcutActionId) => {
        const shortcutAction = shortcutActions.find(
            (action) => action.id === shortcutId,
        )

        if (!shortcutAction?.config.enabled) {
            return undefined
        }

        return <KeyDisplay keys={shortcutAction.config.shortcut} />
    }
    const getDoubleActionTooltip = (shortcutId: ShortcutActionId) => {
        const shortcutAction = shortcutActions.find(
            (action) => action.id === shortcutId,
        )

        if (!shortcutAction?.config.enabled) {
            return undefined
        }

        const keys = shortcutAction.config.shortcut
        return <KeyDisplay keys={[...keys, keys[keys.length - 1]]} />
    }
    const getActionKeys = (shortcutId: ShortcutActionId) => {
        const shortcutAction = shortcutActions.find(
            (action) => action.id === shortcutId,
        )

        return shortcutAction?.config.enabled
            ? shortcutAction.config.shortcut
            : null
    }
    const createHighlightKeys = getActionKeys('createHighlight')
    const createAnnotationKeys = getActionKeys('createAnnotation')
    const deleteTooltip = (
        <div className={'flex flex-col gap-1'}>
            <div className={'flex items-center gap-2 whitespace-nowrap'}>
                <KeyDisplay keys={['cmd', 'z']} />
                <span>to undo last</span>
            </div>
            <div className={'flex items-center gap-2 whitespace-nowrap'}>
                <KeyDisplay keys={['Backspace']} />
                <span>to delete this one</span>
            </div>
        </div>
    )
    const moreMenuOverlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: state.isMoreMenuOpen,
        onClose: logic.closeMoreMenu,
        targetRef: state.moreButtonElement,
        placement: 'bottom-end',
        offset: 5,
        portalContainer: props.portalRoot,
        documentSurface: 'injected',
        disableOverlayRegistration: true,
    })
    const moreMenuItems = [
        {
            id: 'hide',
            label: 'Hide',
            action: logic.closeTooltipByEscape,
            hotkeys: ['Escape'],
        },
        {
            id: 'disable-session',
            label: 'Disable in this session',
            action: () => logic.closeTooltip(false),
            hotkeys: ['Shift', 'Escape'],
        },
        {
            id: 'block-page',
            label: 'Block on this page',
            action: () => {
                void logic.blockHighlightTooltipOnCurrentPage()
            },
        },
        {
            id: 'show-only-my-notes',
            label: state.showOnlyMyNotes
                ? 'Show all notes'
                : 'Show only my notes',
            action: logic.toggleShowOnlyMyNotes,
            hotkeys: createAnnotationKeys && [
                ...createAnnotationKeys,
                createAnnotationKeys[createAnnotationKeys.length - 1],
            ],
        },
        {
            id: 'enable-tooltip',
            label: 'Enable tooltip',
            action: () => {
                void logic.enableHighlightTooltip()
            },
            hotkeys: createHighlightKeys,
            tooltipContent: 'Activate via hotkey when no text selected',
            tooltipPlacement: 'left' as const,
        },
        {
            id: 'enable-auto-highlights',
            label: 'Enable Auto-highlights',
            action: logic.toggleAutoHighlightMode,
            hotkeys: createHighlightKeys && [
                ...createHighlightKeys,
                createHighlightKeys[createHighlightKeys.length - 1],
            ],
            tooltipContent:
                'Activate by double tapping hotkey when no text selected',
            tooltipPlacement: 'left' as const,
        },
    ]
    const menuHotkeyCodes = [
        ...new Set(moreMenuItems.flatMap((item) => item.hotkeys ?? [])),
    ]
    const app = useFrontendApp()
    const { state: menuHotkeyLabels } = useLogic({
        LogicClass: KeyDisplayLogic,
        deps: { bgModules: app.api.background, logger: app.services.logger },
        inputs: { keys: menuHotkeyCodes },
    })
    const renderMenuShortcut = (keys: string[] | null | undefined) => {
        if (!keys?.length) return null

        const labels = keys.map(
            (key) =>
                menuHotkeyLabels.formattedKeys[menuHotkeyCodes.indexOf(key)],
        )
        return labels.every((label) => label != null) ? (
            <MenuShortcut>{labels.join('')}</MenuShortcut>
        ) : null
    }
    const content = (
        <>
            {shouldShowTooltip && (
                <OverlayPortal
                    overlay={tooltipOverlay}
                    portal={SelectionPortal}
                >
                    <Toolbar
                        aria-label="Highlight selection actions"
                        ref={setTooltipPopupElement}
                        style={{
                            ...tooltipOverlay.themeStyle,
                            ...(state.pdfTooltipStyles ??
                                state.tooltipFloatingStyles),
                            zIndex: tooltipOverlay.zIndex,
                        }}
                        onMouseDown={(e) => {
                            // Prevent selection from being lost when clicking on tooltip
                            e.preventDefault()
                            e.stopPropagation()
                        }}
                        id="memex-tooltip"
                        className="pointer-events-auto items-center"
                    >
                        {isAutoHighlightActive ? (
                            <>
                                <span>Auto-Highlighting Active</span>
                                <Separator orientation="vertical" />
                                <span>Auto-Highlights</span>
                                <LazyTooltip
                                    render={
                                        <ButtonComponent
                                            onClick={
                                                logic.toggleAutoHighlightMode
                                            }
                                            aria-pressed={true}
                                            size={'xs'}
                                            variant="ghost"
                                        >
                                            {'Toggle on'}
                                        </ButtonComponent>
                                    }
                                    portalContainer={props.portalRoot}
                                    side="top"
                                    align="center"
                                    sideOffset={4}
                                    content={getDoubleActionTooltip(
                                        'createHighlight',
                                    )}
                                />
                            </>
                        ) : (
                            <>
                                <HighlightColorPicker
                                    colors={colorsArray}
                                    selectedColorId={defaultColorId}
                                    isOpen={state.isColorPickerOpen}
                                    onToggle={logic.toggleColorPicker}
                                    onClose={logic.closeColorPicker}
                                    onSelectColor={(colorId) =>
                                        void logic.selectColor(colorId)
                                    }
                                    onOpenSettings={logic.openSettings}
                                    portalRoot={props.portalRoot}
                                    overlayId="highlight-color-picker"
                                />
                                {isPendingPdfImageSelection ? (
                                    <>
                                        <LazyTooltip
                                            render={
                                                <ButtonComponent
                                                    onClick={() =>
                                                        logic.createHighlight()
                                                    }
                                                    size={'xs'}
                                                    variant="ghost"
                                                >
                                                    {'Highlight'}
                                                </ButtonComponent>
                                            }
                                            portalContainer={props.portalRoot}
                                            side="top"
                                            align="center"
                                            sideOffset={4}
                                            content={getActionTooltip(
                                                'createHighlight',
                                            )}
                                        />
                                        <LazyTooltip
                                            render={
                                                <ButtonComponent
                                                    onClick={(e) =>
                                                        logic.createHighlight({
                                                            openEditor:
                                                                !e.shiftKey,
                                                            addToActiveEditor:
                                                                e.shiftKey,
                                                        })
                                                    }
                                                    size={'xs'}
                                                    variant="ghost"
                                                >
                                                    {'Note'}
                                                </ButtonComponent>
                                            }
                                            portalContainer={props.portalRoot}
                                            side="top"
                                            align="center"
                                            sideOffset={4}
                                            content={getActionTooltip(
                                                'createAnnotation',
                                            )}
                                        />
                                        <LazyTooltip
                                            render={
                                                <ButtonComponent
                                                    onClick={() =>
                                                        logic.askAI({
                                                            source: 'highlight-tooltip',
                                                        })
                                                    }
                                                    size={'xs'}
                                                    variant="ghost"
                                                >
                                                    {'Ask'}
                                                </ButtonComponent>
                                            }
                                            portalContainer={props.portalRoot}
                                            side="top"
                                            align="center"
                                            sideOffset={4}
                                            content={getActionTooltip('askAi')}
                                        />
                                    </>
                                ) : isDrawingSelector ? (
                                    <>
                                        <LazyTooltip
                                            render={
                                                <ButtonComponent
                                                    onClick={(e) =>
                                                        logic.createHighlight({
                                                            openEditor:
                                                                !e.shiftKey,
                                                            addToActiveEditor:
                                                                e.shiftKey,
                                                        })
                                                    }
                                                    size={'xs'}
                                                    variant="ghost"
                                                >
                                                    {'Add Note'}
                                                </ButtonComponent>
                                            }
                                            portalContainer={props.portalRoot}
                                            side="top"
                                            align="center"
                                            sideOffset={4}
                                            content={getActionTooltip(
                                                'createAnnotation',
                                            )}
                                        />
                                    </>
                                ) : isExistingHighlight ? (
                                    <>
                                        <LazyTooltip
                                            render={
                                                <ButtonComponent
                                                    onClick={(e) =>
                                                        logic.createHighlight({
                                                            openEditor:
                                                                !e.shiftKey,
                                                            addToActiveEditor:
                                                                e.shiftKey,
                                                        })
                                                    }
                                                    size={'xs'}
                                                    variant="ghost"
                                                >
                                                    {'Add Note'}
                                                </ButtonComponent>
                                            }
                                            portalContainer={props.portalRoot}
                                            side="top"
                                            align="center"
                                            sideOffset={4}
                                            content={getActionTooltip(
                                                'createAnnotation',
                                            )}
                                        />
                                        <LazyTooltip
                                            render={
                                                <ButtonComponent
                                                    onClick={() =>
                                                        logic.askAI({
                                                            source: 'highlight-tooltip',
                                                        })
                                                    }
                                                    size={'xs'}
                                                    variant="ghost"
                                                >
                                                    {'Ask'}
                                                </ButtonComponent>
                                            }
                                            portalContainer={props.portalRoot}
                                            side="top"
                                            align="center"
                                            sideOffset={4}
                                            content={getActionTooltip('askAi')}
                                        />
                                    </>
                                ) : (
                                    <>
                                        <LazyTooltip
                                            render={
                                                <ButtonComponent
                                                    onClick={(e) =>
                                                        logic.createHighlight({
                                                            addToActiveEditor:
                                                                e.shiftKey,
                                                        })
                                                    }
                                                    size={'xs'}
                                                    variant="ghost"
                                                >
                                                    {'Highlight'}
                                                </ButtonComponent>
                                            }
                                            portalContainer={props.portalRoot}
                                            side="top"
                                            align="center"
                                            sideOffset={4}
                                            content={getActionTooltip(
                                                'createHighlight',
                                            )}
                                        />
                                        <LazyTooltip
                                            render={
                                                <ButtonComponent
                                                    onClick={(e) =>
                                                        logic.createHighlight({
                                                            openEditor:
                                                                !e.shiftKey,
                                                            addToActiveEditor:
                                                                e.shiftKey,
                                                        })
                                                    }
                                                    size={'xs'}
                                                    variant="ghost"
                                                >
                                                    {'Note'}
                                                </ButtonComponent>
                                            }
                                            portalContainer={props.portalRoot}
                                            side="top"
                                            align="center"
                                            sideOffset={4}
                                            content={getActionTooltip(
                                                'createAnnotation',
                                            )}
                                        />
                                        <LazyTooltip
                                            render={
                                                <ButtonComponent
                                                    onClick={() =>
                                                        logic.askAI({
                                                            source: 'highlight-tooltip',
                                                        })
                                                    }
                                                    size={'xs'}
                                                    variant="ghost"
                                                >
                                                    {'Ask'}
                                                </ButtonComponent>
                                            }
                                            portalContainer={props.portalRoot}
                                            side="top"
                                            align="center"
                                            sideOffset={4}
                                            content={getActionTooltip('askAi')}
                                        />
                                    </>
                                )}
                                {canDeleteClickedSelector && (
                                    <LazyTooltip
                                        render={
                                            <ButtonComponent
                                                onMouseDown={(event) => {
                                                    event.preventDefault()
                                                    event.stopPropagation()
                                                    void logic.deleteHighlight()
                                                }}
                                                onClick={(event) => {
                                                    if (event.detail === 0) {
                                                        event.stopPropagation()
                                                        void logic.deleteHighlight()
                                                    }
                                                }}
                                                aria-label={'Delete highlight'}
                                                size={'xs'}
                                                variant="ghost"
                                            >
                                                {
                                                    <Trash2Icon
                                                        size="16px"
                                                        className="shrink-0"
                                                    />
                                                }
                                            </ButtonComponent>
                                        }
                                        portalContainer={props.portalRoot}
                                        side="top"
                                        align="center"
                                        sideOffset={4}
                                        content={deleteTooltip}
                                    />
                                )}
                                <ButtonComponent
                                    ref={setMoreButtonRef}
                                    size={'xs'}
                                    variant="ghost"
                                    aria-label={
                                        'Open highlight tooltip options'
                                    }
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        logic.toggleMoreMenu()
                                    }}
                                >
                                    {
                                        <EllipsisIcon
                                            size="16px"
                                            className="shrink-0"
                                        />
                                    }
                                </ButtonComponent>
                                {state.isMoreMenuOpen &&
                                    state.moreButtonElement && (
                                        <Menu
                                            {...moreMenuOverlay.rootProps}
                                            modal={false}
                                        >
                                            <MenuPopup
                                                anchor={state.moreButtonElement}
                                                {...moreMenuOverlay.positionProps}
                                                portalProps={
                                                    moreMenuOverlay.portalProps
                                                }
                                                {...moreMenuOverlay.popupProps}
                                                {...moreMenuOverlay.focusProps}
                                                {...moreMenuOverlay.menuPopupProps}
                                                aria-label="Highlight options"
                                                className="w-max max-w-(--available-width)"
                                            >
                                                {moreMenuItems.map((item) => (
                                                    <LazyTooltip
                                                        render={
                                                            <MenuItem
                                                                closeOnClick={
                                                                    false
                                                                }
                                                                onClick={() =>
                                                                    logic.runMoreMenuAction(
                                                                        item.action,
                                                                    )
                                                                }
                                                            >
                                                                {item.label}
                                                                {renderMenuShortcut(
                                                                    item.hotkeys,
                                                                )}
                                                            </MenuItem>
                                                        }
                                                        key={item.id}
                                                        side="left"
                                                        align="center"
                                                        sideOffset={4}
                                                        content={
                                                            item.tooltipContent
                                                        }
                                                    />
                                                ))}
                                            </MenuPopup>
                                        </Menu>
                                    )}
                            </>
                        )}
                    </Toolbar>
                </OverlayPortal>
            )}
            {state.isUndoTooltipVisible && (
                <OverlayPortal overlay={undoOverlay} portal={SelectionPortal}>
                    <div
                        role="presentation"
                        className={'w-max pointer-events-auto'}
                        ref={setUndoPopupElement}
                        style={{
                            ...undoOverlay.themeStyle,
                            ...state.undoTooltipFloatingStyles,
                            zIndex: undoOverlay.zIndex,
                        }}
                        onMouseDown={stopUndoMouseDownPropagation}
                    >
                        <Alert role="status">
                            <AlertDescription>{`Undo ${state.pendingDeletes.length} highlight${state.pendingDeletes.length > 1 ? 's' : ''} (${state.undoCountdown}s)`}</AlertDescription>
                            <ButtonComponent
                                onClick={logic.executeImmediateDelete}
                                variant="ghost"
                            >
                                {'Delete immediately'}
                            </ButtonComponent>
                        </Alert>
                    </div>
                </OverlayPortal>
            )}
        </>
    )

    return content
}

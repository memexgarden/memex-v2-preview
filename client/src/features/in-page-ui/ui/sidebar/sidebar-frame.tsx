import { useEffect, type CSSProperties, type FC, type ReactNode } from 'react'
import {
    DndContext,
    useDraggable,
    useSensor,
    useSensors,
    type Announcements,
} from '@dnd-kit/core'
import { restrictToWindowEdges } from '@dnd-kit/modifiers'
import { useLogic } from '@/features/core/logic/use-logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { MOBILE_BROWSER_ACTION_SIDEBAR_WIDTH_PX } from '@/features/mobile-browser/ui/mobile-browser-bridge'
import { ServerUpdateNotice } from '@/features/self-hosting/ui/server-update-notice'
import {
    mobileOverlayLayerVariants,
    resizeHandleVariants,
    sidebarContainerVariants,
} from './sidebar-variants'
import { FloatingSidebarPositionLogic } from './floating-sidebar-position-logic'
import { FloatingSidebarHeaderSensor } from './floating-sidebar-header-sensor'

export interface SidebarFrameProps {
    isSidebarOpen: boolean
    isTagPickerSidebarOpen: boolean
    shouldShowMobileActionBarRail: boolean
    isObsidianHost: boolean
    isDocumentFlowSidepanel: boolean
    useMobileActionBarLayout: boolean
    useMobileOverlaySidebarLayout: boolean
    isResizing: boolean
    width: number
    minWidth: number
    maxWidth?: number
    zIndex?: number
    canResizeFromKeyboard: boolean
    onResizeKeyDown: (event: { key: string; preventDefault(): void }) => void
    onResizeStart: () => void
    /** Shows the sidebar as a movable panel over the page instead of docked to its edge. */
    isFloating: boolean
    floatingHeader?: ReactNode
    /** Shown in place of the current view while the floating panel's tag picker is open. */
    floatingTagPicker?: ReactNode
    children: ReactNode
}

/** Only a pointer moves the panel; dnd-kit's default texts would read out the draggable's id. */
const PANEL_MOVE_ANNOUNCEMENTS: Announcements = {
    onDragStart: () => 'Moving the Memex panel.',
    onDragOver: () => undefined,
    onDragEnd: () => 'Moved the Memex panel.',
    onDragCancel: () => 'Stopped moving the Memex panel. It is back in place.',
}

/**
 * The sidebar's container: its place on the page, the resize handle and the
 * content column. Docked and floating share one element tree, so switching
 * between them keeps the Dashboard and its open chat mounted.
 */
export const SidebarFrame: FC<SidebarFrameProps> = (props) => {
    const { logic: positionLogic, state: position } = useLogic({
        LogicClass: FloatingSidebarPositionLogic,
        deps: {},
    })
    const sensors = useSensors(
        useSensor(FloatingSidebarHeaderSensor, {
            activationConstraint: { distance: 6 },
        }),
    )
    return (
        <DndContext
            sensors={sensors}
            modifiers={[restrictToWindowEdges]}
            accessibility={{ announcements: PANEL_MOVE_ANNOUNCEMENTS }}
            onDragStart={positionLogic.startDrag}
            onDragMove={positionLogic.moveDrag}
            onDragEnd={positionLogic.endDrag}
            onDragCancel={positionLogic.cancelDrag}
        >
            <SidebarFramePanel
                {...props}
                position={position}
                positionLogic={positionLogic}
            />
        </DndContext>
    )
}

const SidebarFramePanel: FC<
    SidebarFrameProps & {
        position: { offsetX: number; offsetY: number; isDragging: boolean }
        positionLogic: FloatingSidebarPositionLogic
    }
> = (props) => {
    const {
        isSidebarOpen,
        isObsidianHost,
        isDocumentFlowSidepanel,
        useMobileOverlaySidebarLayout,
        shouldShowMobileActionBarRail,
        isFloating,
    } = props
    const floatingTagPicker = isFloating ? props.floatingTagPicker : null
    const isTagPickerShown =
        props.isTagPickerSidebarOpen || Boolean(floatingTagPicker)
    // A layer's `visible` and `pointer-events-auto` override the closed card's, so a closed floating card turns its layers off too.
    const isLayered = props.useMobileActionBarLayout || isFloating
    const isContentLayerActive =
        !isTagPickerShown && (isSidebarOpen || !isFloating)
    const { position, positionLogic } = props
    const { node, setNodeRef, setActivatorNodeRef, listeners } = useDraggable({
        id: 'floating-sidebar',
        disabled: !isFloating,
    })
    // Effect: the window's size and the open panel's layout box keep the floating panel inside the window.
    useEffect(() => {
        if (!isFloating || !isSidebarOpen) {
            return
        }
        const keepInsideWindow = () =>
            positionLogic.keepInsideWindow(node.current)
        keepInsideWindow()
        window.addEventListener('resize', keepInsideWindow)
        return () => window.removeEventListener('resize', keepInsideWindow)
    }, [isFloating, isSidebarOpen, positionLogic, node])
    return (
        <div
            ref={setNodeRef}
            data-sidebar-layout={
                isFloating
                    ? 'floating'
                    : isDocumentFlowSidepanel
                      ? 'document-flow'
                      : 'overlay'
            }
            // Reviewed: RX-12
            role={isFloating ? 'dialog' : undefined}
            aria-modal={isFloating ? false : undefined}
            aria-label={isFloating ? 'Memex' : undefined}
            data-mobile-action-rail-visible={
                shouldShowMobileActionBarRail ? 'true' : 'false'
            }
            className={
                isFloating
                    ? cn(
                          'fixed right-4 bottom-4 flex h-3/4 max-h-180 w-105 origin-bottom-right translate-x-(--floating-sidebar-x) translate-y-(--floating-sidebar-y) overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-lg/5',
                          !position.isDragging &&
                              'motion-safe:transition motion-safe:duration-150 motion-safe:ease-out',
                          isSidebarOpen
                              ? 'visible pointer-events-auto scale-100 opacity-100'
                              : 'invisible pointer-events-none scale-95 opacity-0',
                      )
                    : cn(
                          ` flex overflow-hidden flex-row items-start justify-end  ${isSidebarOpen || shouldShowMobileActionBarRail ? 'pointer-events-auto' : 'pointer-events-none'} ${isObsidianHost || isDocumentFlowSidepanel ? 'relative' : 'fixed right-0 top-0'}`,
                          undefined,
                      )
            }
            style={
                isFloating
                    ? ({
                          zIndex: props.zIndex ?? 1000,
                          '--floating-sidebar-x': `${position.offsetX}px`,
                          '--floating-sidebar-y': `${position.offsetY}px`,
                      } as CSSProperties)
                    : {
                          right:
                              isObsidianHost || isDocumentFlowSidepanel
                                  ? 'auto'
                                  : 0,
                          top:
                              isObsidianHost || isDocumentFlowSidepanel
                                  ? 'auto'
                                  : 0,
                          bottom:
                              useMobileOverlaySidebarLayout &&
                              !(isObsidianHost || isDocumentFlowSidepanel)
                                  ? 0
                                  : undefined,
                          height:
                              isObsidianHost || isDocumentFlowSidepanel
                                  ? '100%'
                                  : '100vh',
                          width:
                              isObsidianHost || isDocumentFlowSidepanel
                                  ? '100%'
                                  : useMobileOverlaySidebarLayout
                                    ? isSidebarOpen ||
                                      !shouldShowMobileActionBarRail
                                        ? '100%'
                                        : `${MOBILE_BROWSER_ACTION_SIDEBAR_WIDTH_PX}px`
                                    : 'auto',
                          zIndex:
                              isObsidianHost || isDocumentFlowSidepanel
                                  ? 'auto'
                                  : (props.zIndex ?? 1000),
                          gridColumn: isDocumentFlowSidepanel ? '2' : 'auto',
                          gridRow: isDocumentFlowSidepanel ? '1' : 'auto',
                          alignSelf: isDocumentFlowSidepanel
                              ? 'stretch'
                              : 'auto',
                          transform: isDocumentFlowSidepanel
                              ? 'none'
                              : isSidebarOpen ||
                                  (!(
                                      isObsidianHost || isDocumentFlowSidepanel
                                  ) &&
                                      useMobileOverlaySidebarLayout &&
                                      shouldShowMobileActionBarRail)
                                ? 'translateX(0)'
                                : 'translateX(100%)',
                      }
            }
        >
            <div
                className={
                    isFloating
                        ? 'flex flex-row min-w-0 size-full'
                        : cn(
                              sidebarContainerVariants({
                                  isResizing: props.isResizing,
                                  isMobile: useMobileOverlaySidebarLayout,
                              }),
                              undefined,
                          )
                }
                style={
                    isFloating
                        ? undefined
                        : {
                              height: useMobileOverlaySidebarLayout
                                  ? '100vh'
                                  : isObsidianHost || isDocumentFlowSidepanel
                                    ? '100%'
                                    : '100vh',
                              width:
                                  isObsidianHost ||
                                  useMobileOverlaySidebarLayout
                                      ? '100%'
                                      : `${props.width}px`,
                          }
                }
            >
                {!props.useMobileActionBarLayout &&
                    !isObsidianHost &&
                    !isFloating && (
                        <div
                            role="separator"
                            aria-orientation="vertical"
                            aria-label="Resize sidebar"
                            tabIndex={
                                props.canResizeFromKeyboard ? 0 : undefined
                            }
                            aria-valuemin={props.minWidth}
                            aria-valuemax={props.maxWidth}
                            aria-valuenow={props.width}
                            onKeyDown={
                                props.canResizeFromKeyboard
                                    ? props.onResizeKeyDown
                                    : undefined
                            }
                            onMouseDown={(e) => {
                                e.preventDefault()
                                props.onResizeStart()
                            }}
                            onTouchStart={(e) => {
                                e.preventDefault()
                                props.onResizeStart()
                            }}
                            className={cn(
                                resizeHandleVariants({
                                    hasLeftBorder: isDocumentFlowSidepanel,
                                }),
                                undefined,
                            )}
                        />
                    )}
                <div className={'flex-1 flex flex-col min-w-12 min-h-0'}>
                    {isFloating ? (
                        <div
                            className="flex shrink-0 cursor-grab touch-none select-none items-center justify-between gap-2 border-b px-3 py-1.5 active:cursor-grabbing"
                            ref={setActivatorNodeRef}
                            {...listeners}
                        >
                            {props.floatingHeader}
                        </div>
                    ) : null}
                    <ServerUpdateNotice className={'m-2 w-auto'} />
                    {/* One element tree for every layout: switching between docked and floating must not remount the open view. */}
                    <div
                        className={
                            isLayered
                                ? 'relative flex-1 min-h-0 w-full overflow-hidden'
                                : 'contents'
                        }
                    >
                        <div
                            // The chat composer forces itself visible, so a hidden layer also leaves the accessibility tree this way.
                            inert={
                                isLayered && !isContentLayerActive
                                    ? true
                                    : undefined
                            }
                            data-active={
                                isLayered
                                    ? isContentLayerActive
                                        ? 'true'
                                        : 'false'
                                    : undefined
                            }
                            className={
                                isLayered
                                    ? mobileOverlayLayerVariants({
                                          isActive: isContentLayerActive,
                                      })
                                    : 'contents'
                            }
                        >
                            {props.children}
                        </div>
                        {floatingTagPicker ? (
                            <div
                                className={mobileOverlayLayerVariants({
                                    isActive: isSidebarOpen,
                                })}
                            >
                                {floatingTagPicker}
                            </div>
                        ) : null}
                    </div>
                </div>
            </div>
        </div>
    )
}

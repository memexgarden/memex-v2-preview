import { Card } from '@/features/core/ui/coss/card'
import { Button } from '@/features/core/ui/coss/button'
import { useEffect, type ReactNode } from 'react'
import type { ThemeBorderRadius } from '@/features/ui-theme/types'
import {
    ContextSidebarHoverBoundaryContext,
    useContextSidebarHoverBoundaryRegistry,
} from './hover-boundary-context'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useLogic } from '@/features/core/logic/use-logic'
import { CONTEXT_SIDEBAR_WIDTH, ContextSidebarShellLogic } from './logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { SIDEBAR_TRANSITION_CLASS } from './transition'
import { BookOpenIcon, Columns2Icon, XIcon } from '@/features/icons'

type ContextSidebarDisplayContext = 'overlay-select' | 'dashboard' | 'sidebar'
type ContextSidebarMode = 'locked' | 'overlay' | 'fullscreen'
export { CONTEXT_SIDEBAR_WIDTH }
export interface ContextSidebarShellProps {
    children: ReactNode
    displayContext?: ContextSidebarDisplayContext
    filterPosition?: 'left' | 'right'
    isOpen: boolean
    mode?: ContextSidebarMode
    isDockedInline?: boolean
    isOverlaySelect?: boolean
    overlaySelectCloseLabel?: string
    borderRadius?: keyof ThemeBorderRadius
    outsideClickLayerTestId?: string
    outsideClickIgnoreSelector?: string
    shouldAnimate?: boolean
    width?: number
    isResizing?: boolean
    onToggleOpen: () => void
    onToggleMode?: () => void
    onMouseEnter?: () => void
    onMouseLeave?: () => void
    onWidthChange?: (width: number) => void
    onResizeStart?: () => void
    onResizeEnd?: (width: number) => void
}
/** The background the shell's panel paints: sidebar when docked in the dashboard, popover while it floats, card otherwise. */
export type ContextSidebarSurface = 'sidebar' | 'popover' | 'card'
export function getContextSidebarSurface(
    props: Pick<
        ContextSidebarShellProps,
        'displayContext' | 'mode' | 'isDockedInline' | 'isOverlaySelect'
    >,
): ContextSidebarSurface {
    const isDashboard = props.displayContext === 'dashboard'
    // Floats over the search or chat column and slides in from its side.
    const isFloatingOverlay =
        !props.isDockedInline &&
        !props.isOverlaySelect &&
        (props.displayContext === 'sidebar' ||
            (isDashboard && props.mode === 'overlay'))
    return isFloatingOverlay ? 'popover' : isDashboard ? 'sidebar' : 'card'
}
export const ContextSidebarShell = (props: ContextSidebarShellProps) => {
    const { contextValue, containsHoverBoundaryTarget } =
        useContextSidebarHoverBoundaryRegistry()
    const { logic } = useLogic({
        LogicClass: ContextSidebarShellLogic,
        deps: {},
        inputs: {
            width: props.width,
            outsideClickIgnoreSelector: props.outsideClickIgnoreSelector,
            containsHoverBoundaryTarget,
            onToggleOpen: props.onToggleOpen,
            onMouseLeave: props.onMouseLeave,
            onWidthChange: props.onWidthChange,
            onResizeStart: props.onResizeStart,
            onResizeEnd: props.onResizeEnd,
        },
    })
    const { setContainerElement } = logic
    const isDashboard = props.displayContext === 'dashboard'
    const mode = props.mode
    const isFloatingOverlay = getContextSidebarSurface(props) === 'popover'
    const Surface = isDashboard || isFloatingOverlay ? 'div' : Card
    const isDockedColumn = isDashboard && mode === 'locked'
    const isResizable =
        props.isOpen &&
        mode === 'locked' &&
        props.displayContext === 'dashboard' &&
        props.onWidthChange != null
    const shouldCloseOnOutsideMouseDown =
        props.isOpen &&
        !props.isDockedInline &&
        !props.isOverlaySelect &&
        (props.displayContext === 'sidebar' ||
            (isDashboard && mode === 'overlay'))
    // Effect: document "mousedown" listener that closes the sidebar on a press outside it while it is open as an overlay.
    useEffect(() => {
        if (!shouldCloseOnOutsideMouseDown) {
            return
        }
        return logic.listenForOutsideMouseDown()
    }, [logic, shouldCloseOnOutsideMouseDown])
    const overlaySideKey = props.filterPosition === 'right' ? 'right' : 'left'
    return (
        <div
            className={cn(
                'relative h-full flex-none min-w-0 z-1',
                // The docked column clips the panel, so the panel can slide out of it without the shell cutting it off first.
                isResizable || isDockedColumn
                    ? 'overflow-visible'
                    : 'overflow-hidden',
                !props.isOpen && 'pointer-events-none',
                mode === 'fullscreen' ? 'w-full' : 'w-0',
                ((props.displayContext === 'dashboard' && mode !== 'locked') ||
                    props.displayContext === 'sidebar') &&
                    'absolute inset-0 overflow-visible',
            )}
            style={{
                zIndex:
                    props.displayContext === 'sidebar'
                        ? props.isOpen
                            ? 122
                            : 1
                        : props.displayContext === 'dashboard' &&
                            mode !== 'locked'
                          ? props.isOpen
                              ? 120
                              : 1
                          : undefined,
            }}
        >
            <div
                data-testid={props.outsideClickLayerTestId}
                className={'fixed inset-0 z-999 pointer-events-none'}
            />
            <Surface
                ref={setContainerElement}
                data-context-sidebar-scroll-root="true"
                onMouseEnter={props.onMouseEnter}
                onMouseLeave={logic.handleMouseLeave}
                className={cn(
                    'flex flex-col overflow-hidden',
                    isDashboard &&
                        !isFloatingOverlay &&
                        'border-e bg-sidebar text-sidebar-foreground',
                    props.isOpen ? 'visible' : 'invisible pointer-events-none',
                    // Menu popup surface (ui-style-guide "menu-popup"), sliding in from its side and back out on close.
                    isFloatingOverlay &&
                        cn(
                            'rounded-lg border bg-popover text-popover-foreground shadow-lg/5',
                            'transition-all duration-200 ease-out',
                            props.isOpen
                                ? 'translate-x-0 opacity-100'
                                : overlaySideKey === 'right'
                                  ? 'translate-x-full opacity-0'
                                  : '-translate-x-full opacity-0',
                        ),
                    // The docked column animates its width and clips the panel: stay visible until the close finishes, and move the panel its full width out to its side and back in, so its edge follows the closing column and the fade ends with the move.
                    isDockedColumn &&
                        cn(
                            'transition-all',
                            SIDEBAR_TRANSITION_CLASS,
                            props.isOpen
                                ? 'translate-x-0 opacity-100'
                                : overlaySideKey === 'right'
                                  ? 'translate-x-full opacity-0'
                                  : '-translate-x-full opacity-0',
                        ),
                    props.isDockedInline || mode === 'locked'
                        ? 'relative h-full min-h-0'
                        : mode === 'fullscreen'
                          ? 'fixed inset-0 z-121'
                          : 'fixed top-2.5 bottom-2.5 z-1000',
                )}
                style={{
                    width:
                        mode === 'fullscreen'
                            ? '100%'
                            : props.isDockedInline || mode === 'locked'
                              ? (props.width ?? CONTEXT_SIDEBAR_WIDTH)
                              : 'min(280px, calc(100vw - 20px))',
                    ...(mode === 'overlay' && !props.isDockedInline
                        ? {
                              [overlaySideKey]:
                                  props.displayContext === 'dashboard'
                                      ? 'var(--memex-dashboard-overlay-sidebar-left-offset, 61px)'
                                      : 10,
                          }
                        : {}),
                }}
            >
                <div className={'box-border flex flex-col min-h-full'}>
                    {props.onToggleMode != null && mode !== 'fullscreen' ? (
                        <div
                            className={
                                'relative z-40 -mb-3.5 flex justify-end bg-linear-to-b from-70% from-sidebar to-transparent px-3 pt-3'
                            }
                        >
                            <LazyTooltip
                                render={<span className="inline-flex" />}
                                placement={'top'}
                                content={
                                    mode === 'overlay'
                                        ? 'Lock side-by-side view'
                                        : 'Use overlay view'
                                }
                            >
                                <Button
                                    onClick={props.onToggleMode}
                                    size={'icon-sm'}
                                    variant={'ghost'}
                                    aria-label={
                                        mode === 'overlay'
                                            ? 'Lock side-by-side view'
                                            : 'Use overlay view'
                                    }
                                >
                                    {mode === 'overlay' ? (
                                        <Columns2Icon className="shrink-0" />
                                    ) : (
                                        <BookOpenIcon className="shrink-0" />
                                    )}
                                </Button>
                            </LazyTooltip>
                        </div>
                    ) : null}
                    {props.isOverlaySelect && props.overlaySelectCloseLabel && (
                        <div className={'mb-6'}>
                            <Button onClick={props.onToggleOpen}>
                                <XIcon className="shrink-0" />
                                {props.overlaySelectCloseLabel}
                            </Button>
                        </div>
                    )}
                    <ContextSidebarHoverBoundaryContext.Provider
                        value={contextValue}
                    >
                        {props.children}
                    </ContextSidebarHoverBoundaryContext.Provider>
                </div>
            </Surface>
            {isResizable && (
                <div
                    aria-label="Resize locked sidebar"
                    role="separator"
                    onPointerDown={logic.handleResizePointerDown}
                    className={
                        'absolute top-0 -right-1 bottom-0 w-2 z-122 flex items-stretch justify-center'
                    }
                />
            )}
        </div>
    )
}

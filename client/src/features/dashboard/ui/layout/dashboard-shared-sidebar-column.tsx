import { ContextSidebarShell } from '@/features/context-sidebar/ui'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { SIDEBAR_TRANSITION_CLASS } from '@/features/context-sidebar/ui/transition'
import type { CSSProperties, ComponentProps } from 'react'

type ContextSidebarShellProps = ComponentProps<typeof ContextSidebarShell>

/** The docked or overlay sidebar column shared by the focused dashboard column. */
export function DashboardSharedSidebarColumn(props: {
    filterPosition: 'left' | 'right'
    isOpen: boolean
    mode: ContextSidebarShellProps['mode']
    isDockedInline: boolean
    width: number
    isResizing: boolean
    shouldAnimate: boolean
    outsideClickLayerTestId: string
    hostRef: (element: HTMLDivElement | null) => void
    onToggleOpen: ContextSidebarShellProps['onToggleOpen']
    onToggleMode: ContextSidebarShellProps['onToggleMode']
    onMouseEnter: ContextSidebarShellProps['onMouseEnter']
    onMouseLeave: ContextSidebarShellProps['onMouseLeave']
    onWidthChange: ContextSidebarShellProps['onWidthChange']
    onResizeStart: () => void
    onResizeEnd: (width: number) => void
}) {
    const { hostRef } = props
    return (
        <div
            className={cn(
                'relative h-full shrink-0 overflow-hidden w-(--dashboard-library-column-width)',
                !props.isResizing &&
                    cn('transition-all', SIDEBAR_TRANSITION_CLASS),
            )}
            style={
                {
                    '--dashboard-library-column-width':
                        props.isOpen && props.isDockedInline
                            ? `${props.width}px`
                            : '0px',
                } as CSSProperties
            }
        >
            <ContextSidebarShell
                displayContext="dashboard"
                filterPosition={props.filterPosition}
                isOpen={props.isOpen}
                mode={props.mode}
                isDockedInline={props.isDockedInline}
                width={props.width}
                isResizing={props.isResizing}
                shouldAnimate={props.shouldAnimate}
                outsideClickLayerTestId={props.outsideClickLayerTestId}
                outsideClickIgnoreSelector="[data-dashboard-sidebar-toggle='true'], [data-dashboard-mode-toggle='true']"
                onToggleOpen={props.onToggleOpen}
                onToggleMode={props.onToggleMode}
                onMouseEnter={props.onMouseEnter}
                onMouseLeave={props.onMouseLeave}
                onWidthChange={props.onWidthChange}
                onResizeStart={props.onResizeStart}
                onResizeEnd={props.onResizeEnd}
            >
                <div
                    data-testid="dashboard-shared-sidebar-host"
                    ref={hostRef}
                    className={'min-h-0 h-full flex flex-col'}
                />
            </ContextSidebarShell>
        </div>
    )
}

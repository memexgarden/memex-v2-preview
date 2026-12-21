import type { CSSProperties } from 'react'
import { ContextSidebarShell } from '@/features/context-sidebar/ui'
import type { ColumnType } from '../dashboard-logic'

export function DashboardSecondaryColumnSidebarOverlay(props: {
    type: ColumnType
    isOpen: boolean
    sideColumnWidth: number
    filterPosition: 'left' | 'right'
    shouldAnimate: boolean
    hostRef: (element: HTMLDivElement | null) => void
    onToggleOpen: () => void
    onMouseEnter: () => void
    onMouseLeave: () => void
}) {
    const { type, hostRef } = props
    return (
        <div
            data-testid={`dashboard-column-sidebar-overlay-${type}`}
            className={
                'absolute top-0 right-0 bottom-0 w-(--dashboard-column-sidebar-overlay-root-width) z-1100 pointer-events-none'
            }
            style={
                {
                    '--dashboard-column-sidebar-overlay-root-width': `${`${props.sideColumnWidth}px`}`,
                    '--memex-dashboard-overlay-sidebar-left-offset': '10px',
                } as CSSProperties
            }
        >
            <ContextSidebarShell
                displayContext="dashboard"
                filterPosition={props.filterPosition}
                isOpen={props.isOpen}
                mode="overlay"
                shouldAnimate={props.shouldAnimate}
                outsideClickLayerTestId={`dashboard-column-sidebar-outside-click-layer-${type}`}
                outsideClickIgnoreSelector="[data-dashboard-sidebar-toggle='true'], [data-dashboard-mode-toggle='true']"
                onToggleOpen={props.onToggleOpen}
                onMouseEnter={props.onMouseEnter}
                onMouseLeave={props.onMouseLeave}
            >
                <div
                    data-testid={`dashboard-column-sidebar-host-${type}`}
                    ref={hostRef}
                    className={'min-h-0 h-full flex flex-col'}
                />
            </ContextSidebarShell>
        </div>
    )
}

import { type CSSProperties, type ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH } from '../../utils/dashboard-layout-constants'

export type DashboardSurfacePlacement =
    | 'single'
    | 'primary'
    | 'secondary'
    | 'hidden'

export function DashboardSurfacePane(props: {
    testId: string
    placement: DashboardSurfacePlacement
    isFocused: boolean
    sideColumnWidth: number
    children: ReactNode
}) {
    const { placement } = props
    const isVisible = placement !== 'hidden'
    return (
        <div
            data-testid={props.testId}
            data-active={isVisible ? 'true' : 'false'}
            data-focused={props.isFocused ? 'true' : 'false'}
            data-placement={placement}
            data-layer={isVisible ? 'active' : 'behind-background'}
            aria-hidden={isVisible ? undefined : true}
            inert={isVisible ? undefined : true}
            className={cn(
                'absolute top-0 bottom-0 left-(--dashboard-surface-pane-left) right-(--dashboard-surface-pane-right) w-(--dashboard-surface-pane-width) flex h-full min-w-0 min-h-0 z-(--dashboard-surface-pane-z-index)',
                placement === 'hidden'
                    ? 'pointer-events-none'
                    : 'pointer-events-auto',
            )}
            style={
                {
                    '--dashboard-surface-pane-left': `${placement === 'secondary' ? 'auto' : '0'}`,
                    '--dashboard-surface-pane-right': `${placement === 'primary' ? `${props.sideColumnWidth + DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH}px` : '0'}`,
                    '--dashboard-surface-pane-width': `${placement === 'secondary' ? `${props.sideColumnWidth}px` : 'auto'}`,
                    '--dashboard-surface-pane-z-index': `${placement === 'hidden' ? -2 : 1}`,
                } as CSSProperties
            }
        >
            {props.children}
        </div>
    )
}

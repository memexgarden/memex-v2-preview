import { cn } from '@/features/core/ui/coss/lib/utils'
import type { ReactNode } from 'react'

/**
 * Port of T3 Code's ActivityShimmerOverlay
 * (apps/web/src/components/chat/TimelineRowParts.tsx): a masked copy of the
 * row in `text-foreground` that sweeps across the muted row. The parent needs
 * `relative overflow-hidden`. The `live-activity-focus*` utilities live in
 * `core/ui/project.css`.
 */
export const ActivityShimmerOverlay = (props: {
    children: ReactNode
    className?: string
}) => (
    <span
        aria-hidden
        className={
            'live-activity-focus pointer-events-none absolute inset-y-0 select-none'
        }
    >
        <span className={'live-activity-focus-counter block'}>
            <span
                className={cn(
                    'live-activity-focus-aligned block text-foreground',
                    props.className,
                )}
            >
                {props.children}
            </span>
        </span>
    </span>
)

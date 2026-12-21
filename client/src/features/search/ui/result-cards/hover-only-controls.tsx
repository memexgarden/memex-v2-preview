import { Children, type ReactNode } from 'react'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useMediaQuery } from '@/features/core/ui/coss/use-media-query'
import type { ResultCardHoverControlsLogic } from './result-card-hover-controls-logic'

/** Where the cluster shows without hover, as its last two classes say. */
const SHOWS_WITHOUT_HOVER_QUERY = '(hover: none), (pointer: coarse)'

/**
 * The footer's hover-only controls of a card (actions, select, notes). They
 * mount when the pointer first enters the card, when keyboard focus enters
 * it, or while a state shows them without hover, and then stay. Until then
 * an empty button holds the place of each, so the footer keeps its size.
 */
export function ResultCardHoverOnlyControls({
    hoverControls,
    mountsAtOnce,
    children,
}: {
    hoverControls: ResultCardHoverControlsLogic
    /** The card is keyboard-focused, its menu is open, or it uses the touch action sheet. */
    mountsAtOnce: boolean
    children: ReactNode
}) {
    const { hasMountedControls } = useLogicState(hoverControls)
    const showsWithoutHover = useMediaQuery(SHOWS_WITHOUT_HOVER_QUERY)
    const showsControls =
        hasMountedControls || mountsAtOnce || showsWithoutHover
    return (
        <div
            ref={showsControls ? hoverControls.keepControlsMounted : undefined}
            className={cn(
                'flex items-center gap-0.5 opacity-0 pointer-events-none group-hover/result-card:opacity-100 group-hover/result-card:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto has-[[aria-expanded=true]]:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto',
                showsWithoutHover && 'opacity-100 pointer-events-auto',
            )}
        >
            {showsControls
                ? children
                : Children.toArray(children).map((control, position) => (
                      <Button
                          key={position}
                          size="icon-sm"
                          variant="ghost"
                          render={<span />}
                          aria-hidden
                          inert
                      />
                  ))}
        </div>
    )
}

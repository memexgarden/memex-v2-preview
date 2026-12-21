import {
    type ComponentProps,
    type MouseEvent,
    type PointerEvent,
    type ReactNode,
} from 'react'
import { useSearchResultHasNotes } from './search-result-details'
import type { IconSource } from '@/features/icons/types'
import { SourceIcon } from '@/features/icons/source-icon'
import { OverlayButton } from '@/features/core/ui/project-registry/overlay-button/overlay-button'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { ResultCardHoverOnlyControls } from './hover-only-controls'
import { CommentIcon, LockKeyholeIcon } from '@/features/icons'

export type ResultCardNotesActionProps = {
    entityType: string
    isPrivate: boolean
    isUnsaved: boolean
}

function useResultCardNotesAction({
    entityType,
    isPrivate,
    isUnsaved,
}: ResultCardNotesActionProps): {
    label: string
    icon: IconSource
    iconFilled: boolean
    hasNotes: boolean
} {
    const isAnnotation = entityType === 'annotation'
    const hasNotes = useSearchResultHasNotes(isAnnotation)
    const label = isUnsaved
        ? 'Comment'
        : isAnnotation
          ? hasNotes
              ? 'Show replies'
              : 'Add reply'
          : hasNotes
            ? 'View Notes'
            : 'Add Notes'
    const showsLock = isAnnotation && isPrivate
    const icon: IconSource = showsLock ? LockKeyholeIcon : CommentIcon
    return { label, icon, iconFilled: !showsLock && hasNotes, hasNotes }
}

export function ResultCardNotesActionIcon({
    size,
    ...action
}: ResultCardNotesActionProps & { size?: string }) {
    const { icon, iconFilled } = useResultCardNotesAction(action)
    return (
        <SourceIcon
            icon={icon}
            size={size}
            className={iconFilled ? 'fill-current/30' : undefined}
        />
    )
}

export function ResultCardNotesActionLabel(action: ResultCardNotesActionProps) {
    return useResultCardNotesAction(action).label
}

export function ResultCardNotesButton({
    onPointerDown,
    onClick,
    buttonVariant = 'ghost',
    ...action
}: ResultCardNotesActionProps & {
    buttonVariant?: 'ghost' | 'outline'
    onPointerDown:
        | ((event: PointerEvent<HTMLButtonElement>) => void)
        | undefined
    onClick: (event: MouseEvent<HTMLButtonElement>) => void
}) {
    const { label, hasNotes } = useResultCardNotesAction(action)
    return (
        <LazyTooltip
            render={
                <OverlayButton
                    variant={buttonVariant}
                    size="icon-sm"
                    aria-label={label}
                    onPointerDown={onPointerDown}
                    onClick={onClick}
                >
                    <CommentIcon
                        className={hasNotes ? 'fill-current/30' : undefined}
                    />
                </OverlayButton>
            }
            content={label}
        />
    )
}

/**
 * The footer's hover-only controls, with the notes button. When the card has
 * notes, the notes button stays visible outside the hover-only group.
 */
export function ResultCardFooterControls({
    notesAction,
    notesButton,
    children,
    ...hoverOnly
}: ComponentProps<typeof ResultCardHoverOnlyControls> & {
    notesAction: ResultCardNotesActionProps
    notesButton: ReactNode
}) {
    const { hasNotes } = useResultCardNotesAction(notesAction)
    const showsNotesWithoutHover = hasNotes && notesButton != null
    return (
        <>
            <ResultCardHoverOnlyControls {...hoverOnly}>
                {children}
                {showsNotesWithoutHover ? null : notesButton}
            </ResultCardHoverOnlyControls>
            {showsNotesWithoutHover && (
                <div className="ml-0.5 flex pointer-events-auto">
                    {notesButton}
                </div>
            )}
        </>
    )
}
